/* oxlint-disable no-await-in-loop */
const { randomUUID } = require("node:crypto");
const { assertShopAccess } = require("../../../apps/shopify/billing");
const { Op, Transaction } = require("sequelize");
const { DateTime } = require("luxon");
const db = require("../../../models/models");
const execution = require("../../../modules/sourceExecution");
const shopify = require("./shopify.client");
const { readOrderPage } = require("./shopify.orders");
const { buildReport, reportOptions } = require("./shopify.reports");

const { enrichSales } = require("./shopify.salesImport");
const bulk = require("./shopify.bulk");
const { visibleRows } = require("./shopify.erasure");

const LEASE_MS = 5 * 60000;
const STALE_MS = 15 * 60000;

// MariaDB returns JSON columns as text. PostgreSQL returns the decoded value.
function decoded(value) {
  return typeof value === "string" ? JSON.parse(value) : value;
}

function binding(connection) {
  return { connectionId: connection.id, teamId: connection.team_id, domain: shopify.storeDomain(connection.host) };
}

async function acquire(connection, lease) {
  const identity = binding(connection);
  await db.ShopifySync.findOrCreate({ where: { connectionId: connection.id }, defaults: identity });
  return db.sequelize.transaction(async (transaction) => {
    const state = await db.ShopifySync.findOne({ where: identity, transaction, lock: transaction.LOCK.UPDATE });
    if (!state || state.disabled) throw new Error("Reconnect the Shopify store before refreshing.");
    if (state.lease && state.leaseUntil > new Date()) return null;
    return state.update({
      lease, leaseUntil: new Date(Date.now() + LEASE_MS), pendingRevision: state.pendingRevision || randomUUID(),
    }, { transaction });
  });
}

function nextWindow(state, now, repair, since) {
  const resumed = decoded(state.window);
  if (resumed) return resumed;
  const last = decoded(state.coverage);
  const end = now.toUTC().toISO();
  if (!last) return { sales: true, start: now.startOf("day").minus({ days: 30 }).toUTC().toISO(), end, kind: "initial" };
  if (repair || !last.sales || !last.repairedAt || now.toMillis() - Date.parse(last.repairedAt) >= 86400000) {
    // Shopify limits default access to the last 60 days. The first local day can be partial.
    return { sales: true, start: now.toUTC().minus({ hours: 60 * 24 }).toISO(), end, kind: "repair" };
  }
  const earliest = Math.min(Date.parse(last.end), since ? new Date(since).getTime() : Infinity);
  const start = DateTime.fromMillis(earliest).minus({ minutes: 10 }).toUTC().toISO();
  return { start, end, kind: "changes" };
}

async function publish(locked, window, shop, transaction) {
  const { connectionId, pendingRevision: revision, publishedRevision } = locked;
  const staging = { connectionId, revision };
  let coverage = { sales: window.sales === true, start: window.start, end: window.end, repairedAt: window.kind === "repair" ? window.end : null };
  let published = revision;
  if (window.kind === "changes") {
    const changed = await db.ShopifyOrderFact.findAll({ where: staging, attributes: ["orderId"], raw: true, transaction });
    for (let offset = 0; offset < changed.length; offset += 500) {
      const orderId = changed.slice(offset, offset + 500).map((fact) => fact.orderId);
      const where = { connectionId, revision: publishedRevision, orderId };
      await db.ShopifyRefundFact.destroy({ where, transaction });
      await db.ShopifyOrderFact.destroy({ where, transaction });
    }
    for (const model of [db.ShopifyOrderFact, db.ShopifyRefundFact]) {
      await model.update({ revision: publishedRevision }, { where: staging, transaction });
    }
    published = publishedRevision;
    coverage = { ...decoded(locked.coverage), end: window.end };
  } else {
    const retired = { connectionId, revision: { [Op.ne]: revision } };
    await db.ShopifyOrderFact.destroy({ where: retired, transaction });
    await db.ShopifyRefundFact.destroy({ where: retired, transaction });
  }
  await locked.update({ shop, coverage, publishedRevision: published, pendingRevision: null,
    window: null, cursor: null, lease: null, leaseUntil: null }, { transaction });
  return coverage;
}

async function* cursorPages(query, search, after) {
  let cursor = after;
  do {
    const page = await readOrderPage(query, { search, after: cursor });
    yield page;
    cursor = page.cursor;
  } while (cursor);
}

async function sync(connection, { repair = false, since, useBulk = false } = {}) {
  const lease = randomUUID();
  const state = await acquire(connection, lease);
  if (!state) return { busy: true };
  const where = { ...binding(connection), lease, disabled: false };
  const revision = state.pendingRevision;
  let bulkWindow;
  try {
    return await execution.runSourceExecution({ connection, cacheHit: false }, async () => {
      const query = await shopify.createClient(connection, { saved: true });
      const { shop } = await query("{ shop { id ianaTimezone currencyCode plan { partnerDevelopment } } }");
      if (state.shop && decoded(state.shop).id !== shop.id) throw new Error("The connected Shopify store has changed.");
      const now = DateTime.now().setZone(shop.ianaTimezone);
      const window = nextWindow(state, now, repair, since);
      const dateField = window.kind === "changes" ? "updated_at" : "created_at";
      const search = `${dateField}:>='${window.start}' ${dateField}:<'${window.end}'`;
      let pages;
      if (!window.bulkId && !window.bulkUnavailable && !state.cursor && window.kind !== "changes") {
        const { ordersCount } = await query("query HistorySize($search: String!) { ordersCount(query: $search, limit: 1000) { count } }", { search });
        if (useBulk || ordersCount?.count >= 1000) {
          try {
            window.bulkId = await bulk.start(query, search);
          } catch (error) {
            if (!error.accessDenied) throw error;
            window.bulkUnavailable = true;
          }
          const [saved] = await db.ShopifySync.update({ window, shop }, { where });
          if (!saved) throw new Error("Shopify refresh was interrupted.");
        }
      }
      if (window.bulkId) {
        bulkWindow = window;
        const operation = await bulk.status(query, window.bulkId);
        if (["CREATED", "RUNNING"].includes(operation?.status)) return { pending: true };
        if (operation?.status !== "COMPLETED") {
          throw new Error("Shopify history import stopped. Run the refresh again.");
        }
        const count = Number(operation.rootObjectCount);
        const fileSize = Number(operation.fileSize);
        if (!Number.isSafeInteger(count) || count < 0 || !Number.isSafeInteger(fileSize) || fileSize < 0
          || (count && !operation.url)) throw new Error("Shopify history is incomplete.");
        const chunks = operation.url ? bulk.download(operation.url, fileSize) : [];
        pages = bulk.batches(query, chunks, count);
      } else {
        pages = cursorPages(query, search, state.cursor);
      }
      let coverage;
      for await (const page of pages) {
        await enrichSales(query, page.rows);
        await db.sequelize.transaction(async (transaction) => {
          const locked = await db.ShopifySync.findOne({ where, transaction, lock: transaction.LOCK.UPDATE });
          if (!locked || locked.pendingRevision !== revision) throw new Error("Shopify refresh was interrupted.");
          const factKey = { connectionId: connection.id, revision };
          const visible = await visibleRows(connection, page.rows, transaction);
          for (const { refunds, ...fact } of visible) {
            await db.ShopifyOrderFact.upsert({
              ...factKey, orderId: fact.id, placedAt: fact.createdAt, fact,
            }, { transaction });
            await db.ShopifyRefundFact.destroy({ where: { ...factKey, orderId: fact.id }, transaction });
            if (refunds.length) await db.ShopifyRefundFact.bulkCreate(refunds.map((r) => ({
              ...factKey, orderId: fact.id, transactionId: r.id, processedAt: r.processedAt, fact: r,
            })), { transaction });
          }
          if (page.cursor) {
            await locked.update({ shop, window, cursor: page.cursor, leaseUntil: new Date(Date.now() + LEASE_MS) }, { transaction });
          } else {
            coverage = await publish(locked, window, shop, transaction);
          }
        });
      }
      return { coverage, method: window.bulkId ? "bulk" : "pages", bulkUnavailable: Boolean(window.bulkUnavailable) };
    });
  } catch (error) {
    if (bulkWindow) {
      // A partial or unreadable export can still be recovered through paginated orders.
      await db.sequelize.transaction(async (transaction) => {
        const locked = await db.ShopifySync.findOne({ where, transaction, lock: transaction.LOCK.UPDATE });
        if (!locked || locked.pendingRevision !== revision) return;
        const staged = { connectionId: connection.id, revision };
        await db.ShopifyRefundFact.destroy({ where: staged, transaction });
        await db.ShopifyOrderFact.destroy({ where: staged, transaction });
        await locked.update({ window: { ...bulkWindow, bulkId: null, bulkUnavailable: true },
          cursor: null, pendingRevision: randomUUID() }, { transaction });
      });
    }
    throw error;
  } finally {
    await db.ShopifySync.update({ lease: null, leaseUntil: null }, { where });
  }
}

async function reports(connection, configurations) {
  const where = { ...binding(connection), disabled: false };
  let state = await db.ShopifySync.findOne({ where });
  const now = new Date();
  for (const config of configurations) reportOptions(config, decoded(state?.shop)?.ianaTimezone || "UTC", now);
  let refreshFailed = false;
  const needsSales = configurations.some((config) => config.resource === "sales" || config.resource === "destinations");
  const needsHistory = needsSales && !decoded(state?.coverage)?.sales;
  if (needsHistory || !state?.coverage || Date.now() - Date.parse(decoded(state.coverage).end) > STALE_MS) {
    try {
      await sync(connection, { repair: needsHistory });
    } catch (error) {
      if (needsHistory || !state?.publishedRevision || [401, 402, 403].includes(error.status)) throw error;
      refreshFailed = true;
    }
  }

  return db.sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ }, async (transaction) => {
    state = await db.ShopifySync.findOne({ where, transaction });
    if (!state?.publishedRevision || (needsSales && !decoded(state.coverage)?.sales)) {
      const message = "The first order import is in progress. Check again in a minute.";
      throw Object.assign(new Error(message), { status: 409, code: "SHOPIFY_IMPORTING", publicMessage: message });
    }
    if (connection.authentication?.type === "shopify_installation") {
      const shop = decoded(state.shop);
      await assertShopAccess({ appId: process.env.CB_SHOPIFY_CLIENT_ID, shopId: shop.id, development: shop.plan?.partnerDevelopment });
    }
    const key = { connectionId: connection.id, revision: state.publishedRevision };
    const facts = await db.ShopifyOrderFact.findAll({ where: key, attributes: ["fact"], raw: true, transaction });
    const payments = await db.ShopifyRefundFact.findAll({ where: key, attributes: ["orderId", "fact"], raw: true, transaction });
    const orders = new Map(facts.map((row) => {
      const fact = decoded(row.fact);
      return [fact.id, { ...fact, refunds: [] }];
    }));
    for (const payment of payments) orders.get(payment.orderId)?.refunds.push(decoded(payment.fact));
    return configurations.map((config) => {
      const result = buildReport(orders.values(), config, decoded(state.shop), decoded(state.coverage), now);
      result.metadata.refreshFailed = refreshFailed;
      result.metadata.storeDomain = where.domain;
      return result;
    });
  });
}

async function report(connection, configuration) {
  const [result] = await reports(connection, [configuration]);
  return result;
}

module.exports = { sync, report, reports };
