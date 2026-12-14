/* oxlint-disable no-await-in-loop */
const { nextCursor } = require("./shopify.orders");

const sales = `sales(first: 20, after: $saleCursor) {
  pageInfo { hasNextPage endCursor }
  nodes { id actionType lineType totalAmount { shopMoney { amount currencyCode } }
    totalTaxAmount { shopMoney { amount } } totalDiscountAmountBeforeTaxes { shopMoney { amount } }
    ... on ProductSale { lineItem { title } }
  }
}`;
const agreements = `agreements(first: 2, after: $agreementCursor) {
  pageInfo { hasNextPage endCursor }
  edges { cursor node { id reason happenedAt ${sales} } }
}`;
const orderSales = `query ReportSales($ids: [ID!]!, $agreementCursor: String, $saleCursor: String, $country: Boolean!) {
  nodes(ids: $ids) { ... on Order {
    id sourceName shippingAddress @include(if: $country) { countryCodeV2 }
    ${agreements}
  } }
}`;
const moreSales = `query MoreAgreementSales($id: ID!, $beforeAgreement: String, $saleCursor: String!) {
  order(id: $id) { agreements(first: 1, after: $beforeAgreement) { nodes { id ${sales} } } }
}`;

async function readSales(query, order) {
  const events = new Map();
  let agreementsPage = order.agreements;
  let beforeAgreement = null;
  while (true) {
    const pageStart = beforeAgreement;
    for (const { cursor, node } of agreementsPage.edges) {
      let page = node.sales;
      let saleCursor;
      do {
        for (const sale of page.nodes) {
          const money = sale.totalAmount.shopMoney;
          events.set(sale.id, {
            date: node.happenedAt, reason: node.reason, action: sale.actionType, type: sale.lineType,
            amount: money.amount, currency: money.currencyCode, tax: sale.totalTaxAmount.shopMoney.amount,
            discount: sale.totalDiscountAmountBeforeTaxes.shopMoney.amount, product: sale.lineItem?.title,
          });
        }
        saleCursor = nextCursor(page, saleCursor);
        if (saleCursor) {
          const result = await query(moreSales, { id: order.id, beforeAgreement, saleCursor });
          const agreement = result.order?.agreements.nodes[0];
          if (agreement?.id !== node.id) throw new Error("The order changed during import. Refresh again.");
          page = agreement.sales;
        }
      } while (saleCursor);
      beforeAgreement = cursor;
    }
    if (!agreementsPage.pageInfo.hasNextPage) break;
    if (!beforeAgreement || beforeAgreement === pageStart || beforeAgreement !== agreementsPage.pageInfo.endCursor) throw new Error("Incomplete sales history.");
    const result = await query(orderSales, { ids: [order.id], agreementCursor: beforeAgreement, country: false });
    agreementsPage = result.nodes[0].agreements;
  }
  return [...events.values()];
}

// Read in small batches to stay within Shopify's requested query cost on standard stores.
async function enrichSales(query, rows) {
  let country = true;
  for (let offset = 0; offset < rows.length; offset += 8) {
    const batch = rows.slice(offset, offset + 8);
    const ids = batch.map((row) => row.id);
    let result;
    try {
      result = await query(orderSales, { ids, country });
    } catch (error) {
      if (!country || !error.accessDenied) throw error;
      country = false;
      result = await query(orderSales, { ids, country });
    }
    for (const [index, row] of batch.entries()) {
      const order = result.nodes[index];
      if (order?.id !== row.id) throw new Error("The order changed during import. Refresh again.");
      if (country) row.country = order.shippingAddress?.countryCodeV2 || null;
      row.channel = order.sourceName || "Unknown";
      row.sales = await readSales(query, order);
    }
  }
}

module.exports = { enrichSales };
