const db = require("../../models/models");
const { httpError } = require("./auth");

function scope(staff) {
  if (!staff.owner) throw httpError(403, "Ask the store owner to review the data request.");
  return { appId: staff.appId, shopId: staff.shopId, domain: staff.domain, status: ["active", "pending"] };
}

async function requests(staff) {
  const install = await db.ShopifyInstallation.findOne({ where: scope(staff) });
  if (!install) return [];
  return db.ShopifyReceipt.findAll({ where: { appId: install.appId, domain: install.domain, generation: install.generation,
    topic: "customers/data_request", status: "awaiting_owner" }, attributes: ["deliveryId", "triggeredAt"],
  order: [["triggeredAt", "ASC"]], limit: 100, raw: true });
}

const json = (value) => typeof value === "string" ? JSON.parse(value) : value;

async function disclosure(staff, deliveryId, acknowledge = false) {
  if (typeof deliveryId !== "string") throw httpError(400, "Select a data request.");
  return db.sequelize.transaction(async (transaction) => {
    const install = await db.ShopifyInstallation.findOne({ where: scope(staff), transaction, lock: transaction.LOCK.UPDATE });
    if (!install) throw httpError(404, "This store has no active connection.");
    const receipt = await db.ShopifyReceipt.findOne({ where: { appId: install.appId, domain: install.domain,
      generation: install.generation, deliveryId, topic: "customers/data_request", status: "awaiting_owner" },
    transaction, lock: transaction.LOCK.UPDATE });
    if (!receipt) throw httpError(404, "This data request is no longer available.");
    if (acknowledge) {
      await receipt.update({ status: "done", referencesJson: null, processedAt: new Date() }, { transaction });
      return { completed: true };
    }
    if (!install.connectionId) return { requestedAt: receipt.triggeredAt, orders: [], refunds: [] };
    const orderId = json(receipt.referencesJson).orderIds;
    const where = { connectionId: install.connectionId, orderId };
    const state = await db.ShopifySync.findByPk(install.connectionId, { transaction, lock: transaction.LOCK.UPDATE });
    const records = async (model) => {
      const rows = await model.findAll({ where, attributes: ["fact", "orderId", "revision"], transaction });
      // Staged records also form part of a disclosure when the first import is incomplete.
      const byId = new Map();
      for (const row of rows) {
        const fact = json(row.fact);
        if (!byId.has(fact.id) || row.revision === state?.publishedRevision) byId.set(fact.id, { ...fact, orderId: row.orderId });
      }
      return [...byId.values()];
    };
    return { requestedAt: receipt.triggeredAt, orders: await records(db.ShopifyOrderFact), refunds: await records(db.ShopifyRefundFact) };
  });
}

module.exports = { disclosure, requests };
