const reportTabs = require("./reportTabs");
const { randomUUID } = require("node:crypto");
const db = require("../../models/models");
const { encrypt, decrypt } = require("../../modules/cbCrypto");
const request = require("../../modules/safeRequest");
const { httpError } = require("./auth");

function httpsOrigin(value) {
  let url;
  try { url = new URL(value); } catch { /* Show the field error below. */ }
  if (url?.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw httpError(400, "Enter the HTTPS address of your Chartbrew API, without a path.");
  }
  return url.origin;
}

function identity(staff) {
  return { appId: staff.appId, shopId: staff.shopId, domain: staff.domain };
}

async function current(staff) {
  const row = await db.ShopifyInstallation.findOne({ where: identity(staff), attributes: ["reportInstance", "status"] });
  return row?.status === "uninstalled" ? null : row?.reportInstance || null;
}

function checkSource(instance, source) {
  if ((instance?.id || "managed") !== (source || "managed")) throw httpError(409, "The Chartbrew connection changed. Reopen the reports.");
}

async function forRequest(staff, source) {
  const instance = await current(staff);
  checkSource(instance, source);
  return instance;
}

async function remoteRequest(origin, key, path, body) {
  try {
    return await request({ url: `${origin}/api/v1/shopify/reports${path}`, method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${key}` }, body, json: true, followRedirect: false,
      timeout: 15000, maximumResponseBytes: 16 * 1024 * 1024 }, { allowPrivateHost: false });
  } catch (error) {
    if (path && error.statusCode === 403 && error.error?.error?.code === "API_KEY_SCOPE_REQUIRED") {
      throw httpError(403, "This filter needs a Data API key with refresh permission.");
    }
    if ([401, 403].includes(error.statusCode)) throw httpError(403, "The instance rejected the API key. Check its read access in Settings.");
    if (error.statusCode === 404 && path) throw httpError(404, "This report is no longer available.");
    throw httpError(502, "Could not reach the Chartbrew report API. Check the API URL and instance version in Settings.");
  }
}

async function catalog(origin, key) {
  const result = await remoteRequest(origin, key, "");
  if (!Array.isArray(result?.reports) || !result.reports.every((r) => Number.isSafeInteger(r?.id) && r.id > 0 && typeof r.name === "string")) {
    throw httpError(502, "This instance does not provide the Shopify report API. Check its address and version.");
  }
  return { teamRef: /^[a-f0-9]{64}$/.test(result.teamRef || "") ? result.teamRef : null,
    reports: result.reports.map(({ id, name }) => ({ id, name })) };
}

function describe(instance) {
  return { mode: instance ? "self-hosted" : "managed", url: instance?.url || "", source: instance?.id || "managed" };
}

async function settings(staff, body) {
  if (!staff.owner) throw httpError(403, "Ask the store owner to manage this connection.");
  if (!body.mode) return describe(await current(staff));
  let replacement = null;
  let available;
  let previousTeam;
  if (body.mode === "self-hosted") {
    const url = httpsOrigin(body.url);
    if (typeof body.key !== "string" || !body.key.trim() || body.key.length > 8192) throw httpError(400, "Enter a Chartbrew Data API key.");
    const key = body.key.trim();
    const existing = await forRequest(staff, body.source);
    available = await catalog(url, key);
    if (existing?.url === url && available.teamRef) {
      previousTeam = existing.teamRef;
      if (!previousTeam) {
        // Older bindings have no team reference. Verify it with the original key before copying any tabs.
        try {
          previousTeam = (await catalog(url, decrypt(existing.key))).teamRef;
        } catch (error) {
          if (error.status !== 403) throw error;
        }
      }
    }
    replacement = { id: randomUUID(), url, teamRef: available.teamRef, key: encrypt(key), reports: [] };
  } else if (body.mode !== "managed") throw httpError(400, "Choose a Chartbrew connection.");
  return db.sequelize.transaction(async (transaction) => {
    const where = identity(staff);
    await db.ShopifyInstallation.findOrCreate({ where, defaults: { ...where, status: "pending", generation: randomUUID(), installedAt: new Date() }, transaction });
    const row = await db.ShopifyInstallation.findOne({ where, transaction, lock: transaction.LOCK.UPDATE });
    checkSource(row.reportInstance, body.source);
    if (row.status === "uninstalled") {
      if (await db.ShopifyReceipt.count({ where: { appId: staff.appId, domain: staff.domain, generation: row.generation, status: ["pending", "invalidate"] }, transaction })) {
        throw httpError(409, "The previous connection is being removed. Try again shortly.");
      }
      await row.update({ status: "pending", generation: randomUUID(), installedAt: new Date(), uninstalledAt: null }, { transaction });
    }
    const previous = row.reportInstance;
    if (replacement?.teamRef && previous?.url === replacement.url && previousTeam === replacement.teamRef) {
      replacement.reports = reportTabs(available.reports, previous.reports).map((item) => item.id);
    }
    await row.update({ reportInstance: replacement }, { transaction });
    return describe(replacement);
  });
}

async function list(staff, instance) {
  const result = { domain: staff.domain, connected: true, owner: staff.owner, canManageReports: staff.canManageReports,
    name: staff.name, source: instance.id, instanceUrl: instance.url, reports: [] };
  let items;
  try { ({ reports: items } = await catalog(instance.url, decrypt(instance.key))); } catch (error) {
    // Permission changes must also remove any report already open in Shopify.
    return { ...result, instanceError: staff.canManageReports ? error.publicMessage : "Reports are unavailable. Ask a store admin to check the Chartbrew connection.", temporary: error.status === 502 };
  }
  const latest = await forRequest(staff, instance.id);
  result.reports = reportTabs(items, latest.reports);
  if (staff.canManageReports) result.available = items.filter((item) => !latest.reports.includes(item.id));
  return result;
}

async function change(staff, instance, { action, projectId }) {
  if (!staff.canManageReports) throw httpError(403, "Ask a store admin to manage reports.");
  if (!["show", "main", "remove"].includes(action)) throw httpError(400, "Choose a report action.");
  const { reports: items } = await catalog(instance.url, decrypt(instance.key));
  if (action !== "remove" && !items.some((item) => item.id === projectId)) {
    throw httpError(404, "This report is no longer available.");
  }
  await db.sequelize.transaction(async (transaction) => {
    const row = await db.ShopifyInstallation.findOne({ where: identity(staff), transaction, lock: transaction.LOCK.UPDATE });
    const saved = row?.reportInstance;
    checkSource(saved, instance.id);
    const ids = saved.reports.filter((id) => id !== projectId);
    if (action === "show") {
      if (saved.reports.includes(projectId)) return;
      ids.push(projectId);
    } else {
      if (!saved.reports.includes(projectId)) throw httpError(409, "The report list changed. Open Manage reports again.");
      if (action === "main") ids.unshift(projectId);
      else if (saved.reports[0] === projectId) {
        const next = reportTabs(items, ids, null)[0];
        if (next) {
          ids.splice(ids.indexOf(next.id), 1);
          ids.unshift(next.id);
        }
      }
    }
    await row.update({ reportInstance: { ...saved, reports: ids } }, { transaction });
  });
}

async function view(staff, instance, { projectId, charts }) {
  if (!instance.reports.includes(projectId)) throw httpError(404, "This report is not shared with the store.");
  const result = await remoteRequest(instance.url, decrypt(instance.key), `/${projectId}`, { charts });
  const latest = await forRequest(staff, instance.id);
  if (!latest.reports.includes(projectId)) throw httpError(404, "This report is no longer shared with the store.");
  return result;
}

module.exports = { httpsOrigin, current, forRequest, settings, list, change, view };
