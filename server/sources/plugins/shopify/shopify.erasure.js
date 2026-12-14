const { createHmac } = require("node:crypto");
const db = require("../../../models/models");

function orderHash(connectionId, orderId) {
  return createHmac("sha256", process.env.CB_ENCRYPTION_KEY)
    .update(JSON.stringify([connectionId, orderId])).digest("hex");
}

async function visibleRows(connection, rows, transaction) {
  if (connection.authentication?.type !== "shopify_installation" || !rows.length) return rows;
  const ids = rows.map((row) => orderHash(connection.id, row.id));
  const erased = await db.ShopifyErasure.findAll({
    where: { connectionId: connection.id, orderHash: ids }, attributes: ["orderHash"], raw: true, transaction,
  });
  const hidden = new Set(erased.map((row) => row.orderHash));
  return rows.filter((_row, index) => !hidden.has(ids[index]));
}

module.exports = { orderHash, visibleRows };
