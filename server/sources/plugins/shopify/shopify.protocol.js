const { createClient, storeDomain } = require("./shopify.client");
const sourceExecution = require("../../../modules/sourceExecution");
const { report } = require("./shopify.sync");
const { visibleRows } = require("./shopify.erasure");
const db = require("../../../models/models");

const ORDERS_QUERY = `query RecentOrders($first: Int!) {
  orders(first: $first, sortKey: CREATED_AT, reverse: true) {
    nodes {
      id name test createdAt cancelledAt displayFinancialStatus
      currentTotalPriceSet { shopMoney { amount currencyCode } }
    }
  }
}`;

async function fetchOrders(connection, first, saved = false) {
  const query = await createClient(connection, { saved });
  const { orders } = await query(ORDERS_QUERY, { first });
  if (!Array.isArray(orders?.nodes)) throw new Error("Could not read orders. Try again.");

  const visible = await visibleRows(connection, orders.nodes);
  return visible.map((order) => ({
    id: order.id,
    order: order.name,
    test: Boolean(order.test),
    createdAt: order.createdAt,
    cancelledAt: order.cancelledAt,
    paymentStatus: order.displayFinancialStatus,
    total: Number(order.currentTotalPriceSet.shopMoney.amount),
    currency: order.currentTotalPriceSet.shopMoney.currencyCode,
  }));
}

function readOrders(connection, first) {
  return sourceExecution.runSourceExecution({ connection, cacheHit: false }, () => fetchOrders(connection, first, true));
}

async function testConnection({ connection }) {
  await fetchOrders(connection, 1, true);
  return { success: true };
}

async function prepareConnectionData({ connection, existingConnection, user }) {
  const grants = connection.project_ids;
  if (grants != null) {
    if (!Array.isArray(grants) || grants.some((id) => !Number.isSafeInteger(id) || id <= 0)) throw new Error("Select valid dashboards.");
    if (Array.isArray(user?.projects)) {
      const existing = existingConnection?.project_ids || [];
      const changed = [...new Set([...existing, ...grants])].filter((id) => existing.includes(id) !== grants.includes(id));
      if (changed.some((id) => !user.projects.includes(id))) throw new Error("401");
    }
    if (grants.length && await db.Project.count({ where: { team_id: connection.team_id, id: grants } }) !== new Set(grants).size) {
      throw new Error("Select dashboards in this team.");
    }
  }
  if (existingConnection?.authentication?.type === "shopify_installation") {
    return { name: connection.name || existingConnection.name, project_ids: connection.project_ids ?? existingConnection.project_ids };
  }
  if (connection.authentication?.type === "shopify_installation") throw new Error("Connect this store from Shopify.");
  const host = storeDomain(connection.host || existingConnection?.host);
  if (existingConnection?.id && host !== existingConnection.host) {
    throw new Error("Create a new connection for a different Shopify store.");
  }
  const username = (connection.username || existingConnection?.username || "").trim();
  const sameApp = existingConnection?.host === host && existingConnection.username === username;
  const password = connection.password || (sameApp && existingConnection.password);
  const data = { type: "api", subType: "shopify", host, username, password,
    name: connection.name || existingConnection?.name || "Shopify", team_id: connection.team_id,
    ...(grants != null && { project_ids: grants }) };
  await fetchOrders(data, 1);
  return data;
}

async function previewDataRequest({ connection, dataRequest }) {
  if (dataRequest?.configuration?.source === "shopify") {
    const responseData = await report(connection, dataRequest.configuration);
    return { dataRequest, connection_id: connection.id, responseData };
  }
  const data = await readOrders(connection, 25);
  return { dataRequest, connection_id: connection.id, responseData: { data } };
}

async function runDataRequest({ connection, dataRequest }) {
  const saved = await db.Connection.findByPk(connection.id);
  return previewDataRequest({ connection: saved, dataRequest });
}

function redactConnection({ connection }) {
  const copy = { ...connection };
  delete copy.password;
  return copy;
}

module.exports = {
  actions: {
    previewOrders: ({ connection }) => readOrders(connection, 25),
    previewReport: ({ connection, params }) => report(connection, params.configuration || {}),
  },
  prepareConnectionData,
  previewDataRequest,
  redactConnection,
  runDataRequest,
  testConnection,
  async testUnsavedConnection({ connection }) {
    await fetchOrders(connection, 1);
    return { success: true };
  },
};
