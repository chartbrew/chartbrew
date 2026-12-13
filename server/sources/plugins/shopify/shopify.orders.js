const PAGE_INFO = "pageInfo { hasNextPage endCursor }";
const LINE_FIELDS = "requiresShipping fulfillableQuantity";
const TRANSACTION_FIELDS = "id kind status processedAt amountSet { shopMoney { amount currencyCode } }";

const ORDER_FIELDS = `id name test createdAt updatedAt cancelledAt displayFinancialStatus displayFulfillmentStatus
  currentTotalPriceSet { shopMoney { amount currencyCode } } refunds { id }`;

const ORDER_PAGE = `query ReportOrders($search: String!, $after: String) {
  orders(first: 20, after: $after, query: $search, sortKey: UPDATED_AT) {
    ${PAGE_INFO}
    nodes {
      ${ORDER_FIELDS}
      lineItems(first: 10) { ${PAGE_INFO} nodes { ${LINE_FIELDS} } }
    }
  }
}`;
const MORE_LINES = `query ReportLines($id: ID!, $after: String!) {
  order(id: $id) { lineItems(first: 100, after: $after) { ${PAGE_INFO} nodes { ${LINE_FIELDS} } } }
}`;
const REFUND_PAYMENTS = `query RefundPayments($id: ID!, $after: String) {
  refund(id: $id) { transactions(first: 100, after: $after) { ${PAGE_INFO} nodes { ${TRANSACTION_FIELDS} } } }
}`;

function nextCursor(page, previous) {
  if (!Array.isArray(page?.nodes) || !page.pageInfo) throw new Error("Shopify returned an incomplete page.");
  if (!page.pageInfo.hasNextPage) return null;
  const cursor = page.pageInfo.endCursor;
  if (!cursor || cursor === previous) throw new Error("Could not continue the Shopify report. Try again.");
  return cursor;
}

async function readOrder(query, order) {
  let linePage = order.lineItems;
  let cursor = nextCursor(linePage);
  let openUnits = 0;
  while (true) { // oxlint-disable-line no-constant-condition
    for (const line of linePage.nodes) {
      if (line.requiresShipping) openUnits += line.fulfillableQuantity;
    }
    if (!cursor) break;
    // oxlint-disable-next-line no-await-in-loop
    const result = await query(MORE_LINES, { id: order.id, after: cursor });
    linePage = result.order?.lineItems;
    cursor = nextCursor(linePage, cursor);
  }

  return orderFact(query, order, openUnits);
}

async function orderFact(query, order, openUnits) {
  const refunds = new Map();
  for (const refund of order.refunds) {
    let after = null;
    do {
      // oxlint-disable-next-line no-await-in-loop
      const result = await query(REFUND_PAYMENTS, { id: refund.id, after });
      const page = result.refund?.transactions;
      after = nextCursor(page, after);
      for (const row of page.nodes.filter((payment) => payment.kind === "REFUND")) {
        refunds.set(row.id, {
          id: row.id, refundId: refund.id, status: row.status, processedAt: row.processedAt,
          amount: row.amountSet.shopMoney.amount, currency: row.amountSet.shopMoney.currencyCode,
        });
      }
    } while (after);
  }
  return {
    id: order.id, order: order.name, test: order.test, createdAt: order.createdAt,
    updatedAt: order.updatedAt, cancelledAt: order.cancelledAt, paymentStatus: order.displayFinancialStatus,
    fulfillmentStatus: order.displayFulfillmentStatus, openUnits,
    total: order.currentTotalPriceSet.shopMoney.amount,
    currency: order.currentTotalPriceSet.shopMoney.currencyCode, refunds: [...refunds.values()],
  };
}

async function readOrderPage(query, { search, after = null }) {
  const { orders } = await query(ORDER_PAGE, { search, after });
  const cursor = nextCursor(orders, after);
  const rows = [];
  for (const order of orders.nodes) {
    // Limit nested Shopify calls to one at a time per shop.
    // oxlint-disable-next-line no-await-in-loop
    rows.push(await readOrder(query, order));
  }
  return { rows, cursor };
}

module.exports = { LINE_FIELDS, ORDER_FIELDS, nextCursor, orderFact, readOrderPage };
