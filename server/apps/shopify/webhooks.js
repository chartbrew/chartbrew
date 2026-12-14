const { createHmac, randomUUID, timingSafeEqual } = require("node:crypto");
const { Op } = require("sequelize");
const db = require("../../models/models");
const { storeDomain } = require("../../sources/plugins/shopify/shopify.client");
const { orderHash } = require("../../sources/plugins/shopify/shopify.erasure");
const { httpError } = require("./auth");

const orderTopics = ["orders/create", "orders/updated", "orders/cancelled", "refunds/create"];
const topics = new Set([...orderTopics, "orders/delete", "app/uninstalled", "app/scopes_update",
  "customers/data_request", "customers/redact", "shop/redact"]);

function verifiedEvent(headers, raw) {
  const secret = process.env.CB_SHOPIFY_CLIENT_SECRET;
  const signature = headers["x-shopify-hmac-sha256"] || "";
  if (!secret || !Buffer.isBuffer(raw) || !/^[a-zA-Z0-9+/]{43}=$/.test(signature)) {
    throw httpError(401, "Invalid Shopify signature.");
  }
  const expected = createHmac("sha256", secret).update(raw).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, "base64"))) throw httpError(401, "Invalid Shopify signature.");
  const topic = headers["x-shopify-topic"];
  const deliveryId = headers["x-shopify-webhook-id"];
  if (!topics.has(topic) || !/^[a-zA-Z0-9-]{1,128}$/.test(deliveryId || "")) throw httpError(400, "Invalid delivery.");
  let domain;
  let body;
  try {
    domain = storeDomain(headers["x-shopify-shop-domain"]);
    body = JSON.parse(raw.toString("utf8"));
  } catch {
    throw httpError(400, "Invalid delivery.");
  }
  if (!body || typeof body !== "object") throw httpError(400, "Invalid delivery.");
  const shopId = topic === "app/uninstalled" ? body.id : body.shop_id;
  const shopDomain = topic === "app/uninstalled" ? body.myshopify_domain : body.shop_domain;
  if (shopDomain && domain !== shopDomain) throw httpError(400, "Invalid store.");
  if (topic.startsWith("customers/") || topic === "shop/redact" || topic === "app/uninstalled") {
    if (!shopId || !shopDomain) throw httpError(400, "Missing store identity.");
  }
  if (topic === "app/scopes_update" && !Array.isArray(body.current)) {
    throw httpError(400, "Missing scope information.");
  }
  const date = headers["x-shopify-triggered-at"];
  const triggeredAt = date && new Date(date);
  if (!Number.isFinite(triggeredAt?.getTime())) throw httpError(400, "Missing delivery time.");
  let ids = [];
  if (topic === "orders/delete") ids = [body.id];
  if (topic === "customers/redact") ids = body.orders_to_redact || [];
  if (topic === "customers/data_request") ids = body.orders_requested || [];
  if (!Array.isArray(ids) || ids.some((id) => !/^[1-9]\d*$/.test(String(id)) || (typeof id === "number" && !Number.isSafeInteger(id)))) {
    throw httpError(400, "Invalid order reference.");
  }
  return { topic, deliveryId, domain, triggeredAt, lostOrders: topic === "app/scopes_update" && !body.current.includes("read_orders"),
    shopId: shopId ? `gid://shopify/Shop/${shopId}` : null,
    orderIds: [...new Set(ids.map((id) => `gid://shopify/Order/${id}`))] };
}

async function disable(install, triggeredAt, transaction) {
  await install.update({ status: "uninstalled", reportManagers: [], reportInstance: null, reportIds: [], allowedReportIds: [], credentials: null, uninstalledAt: triggeredAt }, { transaction });
  await db.ShopifyLink.destroy({ where: { appId: install.appId, shopId: install.shopId }, transaction });
  if (!install.connectionId) return;
  const identity = { connectionId: install.connectionId, teamId: install.teamId, domain: install.domain };
  await db.ShopifySync.findOrCreate({ where: { connectionId: install.connectionId }, defaults: { ...identity, disabled: true }, transaction });
  await db.ShopifySync.update({ disabled: true, lease: null, leaseUntil: null, publishedRevision: null,
    pendingRevision: null, cursor: null, coverage: null, window: null }, { where: identity, transaction });
  await db.Connection.update({ active: false }, { where: { id: install.connectionId, team_id: install.teamId }, transaction });
}

async function disconnectInstallation(install, transaction) {
  if (!install || install.status === "uninstalled") return;
  const triggeredAt = new Date();
  await disable(install, triggeredAt, transaction);
  await db.ShopifyReceipt.create({ appId: install.appId, deliveryId: randomUUID(), topic: "owner/disconnect",
    generation: install.generation, domain: install.domain, triggeredAt, referencesJson: {}, status: "pending" }, { transaction });
}

async function disconnect(staff) {
  if (!staff.owner) throw httpError(403, "Ask your store owner to disconnect Chartbrew.");
  await db.sequelize.transaction(async (transaction) => {
    const install = await db.ShopifyInstallation.findOne({ where: { appId: staff.appId, shopId: staff.shopId, domain: staff.domain },
      transaction, lock: transaction.LOCK.UPDATE });
    await disconnectInstallation(install, transaction);
  });
}

async function receive(headers, raw) {
  const event = verifiedEvent(headers, raw);
  const { topic, domain, deliveryId, triggeredAt } = event;
  const appId = process.env.CB_SHOPIFY_CLIENT_ID;
  if (!appId) throw httpError(503, "Shopify is unavailable.");
  const key = { appId, topic, deliveryId };
  return db.sequelize.transaction(async (transaction) => {
    const install = await db.ShopifyInstallation.findOne({
      where: { appId, domain, ...(event.shopId && { shopId: event.shopId }) }, transaction, lock: transaction.LOCK.UPDATE,
    });
    const stale = !install || triggeredAt < install.installedAt;
    const [receipt, created] = await db.ShopifyReceipt.findOrCreate({ where: key, defaults: {
      ...key, domain, generation: install?.generation, triggeredAt, referencesJson: { orderIds: event.orderIds },
      status: stale ? "ignored" : "pending", processedAt: stale ? new Date() : null,
    }, transaction });
    if (!created || stale) return;
    if (topic === "app/scopes_update" && !event.lostOrders) {
      await receipt.update({ status: "done", processedAt: new Date(), referencesJson: null }, { transaction });
      return;
    }
    if (topic === "app/uninstalled" || topic === "shop/redact" || event.lostOrders) await disable(install, triggeredAt, transaction);
    if (topic === "customers/data_request") await receipt.update({ status: "awaiting_owner" }, { transaction });
  });
}

async function removeFacts(install, topic, references, transaction) {
  const connectionId = install.connectionId;
  if (!connectionId) return;
  const ids = references.orderIds || [];
  const all = ["owner/disconnect", "shop/redact", "app/uninstalled", "app/scopes_update"].includes(topic);
  const where = all ? { connectionId } : { connectionId, orderId: ids };
  await db.ShopifySync.findByPk(connectionId, { transaction, lock: transaction.LOCK.UPDATE });
  if (!all && ids.length) {
    await db.ShopifyErasure.bulkCreate(ids.map((id) => ({ connectionId, orderHash: orderHash(connectionId, id) })),
      { ignoreDuplicates: true, transaction });
  }
  await db.ShopifyOrderFact.destroy({ where, transaction });
  await db.ShopifyRefundFact.destroy({ where, transaction });
}

async function erase(receipt, install, transaction) {
  const refs = typeof receipt.referencesJson === "string" ? JSON.parse(receipt.referencesJson) : receipt.referencesJson;
  await removeFacts(install, receipt.topic, refs, transaction);
  // Persist invalidation work until dependent dashboards and caches acknowledge cleanup.
  await receipt.update({ status: "invalidate", referencesJson: null }, { transaction });
}

async function processReceipt(key, { refresh, invalidate }) {
  const pending = await db.ShopifyReceipt.findOne({ where: key });
  if (!pending || !["pending", "invalidate"].includes(pending.status)) return;
  const binding = { appId: key.appId, domain: pending.domain, generation: pending.generation };
  const install = await db.ShopifyInstallation.findOne({ where: binding });
  if (install && pending.status === "pending" && orderTopics.includes(key.topic) && install.status === "active") {
    const connection = await db.Connection.findOne({ where: { id: install.connectionId, team_id: install.teamId, active: true } });
    if (connection) {
      const result = await refresh(connection, { since: pending.triggeredAt });
      if (result.busy || result.pending) throw new Error("Store refresh is in progress.");
    }
  }
  const remove = ["owner/disconnect", "customers/redact", "shop/redact", "app/uninstalled", "app/scopes_update", "orders/delete"].includes(key.topic);
  if (install && remove && pending.status === "pending") {
    await db.sequelize.transaction(async (transaction) => {
      const current = await db.ShopifyInstallation.findOne({ where: binding, transaction, lock: transaction.LOCK.UPDATE });
      const receipt = await db.ShopifyReceipt.findOne({ where: key, transaction, lock: transaction.LOCK.UPDATE });
      if (current && receipt.status === "pending") await erase(receipt, current, transaction);
    });
  }
  if (install?.connectionId && remove) await invalidate(install.connectionId);
  await db.sequelize.transaction(async (transaction) => {
    const current = install && await db.ShopifyInstallation.findOne({ where: binding, transaction, lock: transaction.LOCK.UPDATE });
    if (current && key.topic === "shop/redact" && current.status === "uninstalled") {
      if (current.connectionId) {
        await db.ShopifyErasure.destroy({ where: { connectionId: current.connectionId }, transaction });
        await db.ShopifySync.destroy({ where: { connectionId: current.connectionId }, transaction });
        const connection = await db.Connection.findOne({ where: { id: current.connectionId, team_id: current.teamId }, transaction });
        if (connection) {
          connection.setDataValue("host", null);
          await connection.update({ name: "Disconnected Shopify store", active: false }, { fields: ["host", "name", "active"], transaction });
        }
      }
      await db.ShopifyReceipt.destroy({ where: { ...binding, deliveryId: { [Op.ne]: key.deliveryId } }, transaction });
      await current.destroy({ transaction });
    }
    await db.ShopifyReceipt.update({ status: "done", referencesJson: null, processedAt: new Date(),
      ...(key.topic === "shop/redact" && { domain: "", generation: null }) }, { where: key, transaction });
  });
}

module.exports = { orderTopics, disconnectInstallation, disconnect, processReceipt, receive, verifiedEvent };
