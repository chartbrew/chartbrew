/* oxlint-disable no-await-in-loop */
const { Agent, request } = require("undici");
const { StringDecoder } = require("node:string_decoder");
const { validateOutboundUrl } = require("../../../modules/outboundTargetPolicy");
const pinnedLookup = require("../../../modules/createPinnedLookup");
const { ORDER_FIELDS, LINE_FIELDS, orderFact } = require("./shopify.orders");

const STATUS = `query ImportStatus($id: ID!) {
  bulkOperation(id: $id) { id status url rootObjectCount fileSize }
}`;

async function start(query, search) {
  const document = `{ orders(query: ${JSON.stringify(search)}) { edges { node {
    ${ORDER_FIELDS} lineItems { edges { node { id ${LINE_FIELDS} } } }
  } } } }`;
  const { bulkOperationRunQuery: result } = await query(`mutation StartReportImport($document: String!) {
    bulkOperationRunQuery(query: $document, groupObjects: true) { bulkOperation { id } userErrors { code } }
  }`, { document });
  if (!result?.bulkOperation?.id || result.userErrors.length) throw new Error("Shopify could not start the history import. Try again.");
  return result.bulkOperation.id;
}

async function* download(url, fileSize) {
  const target = new URL(url);
  if (target.protocol !== "https:" || target.username || target.password) throw new Error("Invalid history file.");
  const validated = await validateOutboundUrl(target.href, { allowPrivateHost: false, allowedPorts: [443] });
  const dispatcher = new Agent({ connect: { lookup: pinnedLookup(validated.hostname, validated.resolvedAddresses), timeout: 10000 } });
  try {
    const response = await request(target.href, { dispatcher, maxRedirections: 0, headersTimeout: 20000, bodyTimeout: 30000 });
    if (response.statusCode !== 200) {
      response.body.destroy();
      const error = new Error("Shopify history file is unavailable.");
      error.expired = [403, 404, 410].includes(response.statusCode);
      throw error;
    }
    let bytes = 0;
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > fileSize) throw new Error("Shopify history file has an unexpected size.");
      yield chunk;
    }
    if (bytes !== fileSize) throw new Error("Shopify history download stopped early.");
  } finally {
    await dispatcher.destroy();
  }
}

async function* lines(chunks) {
  const decoder = new StringDecoder("utf8");
  let remainder = "";
  for await (const chunk of chunks) {
    const rows = (remainder + decoder.write(chunk)).split("\n");
    remainder = rows.pop();
    if (remainder.length > 2 ** 20) throw new Error("Shopify history contains an oversized record.");
    for (const row of rows) if (row.trim()) yield JSON.parse(row);
  }
  const last = remainder + decoder.end();
  if (last.trim()) yield JSON.parse(last);
}

async function* batches(query, chunks, expectedOrders) {
  let parent;
  let openUnits = 0;
  let count = 0;
  let rows = [];
  for await (const row of lines(chunks)) {
    if (row.__parentId) {
      if (!parent || row.__parentId !== parent.id || !Number.isInteger(row.fulfillableQuantity)) throw new Error("Invalid Shopify order line.");
      if (row.requiresShipping) openUnits += row.fulfillableQuantity;
    } else {
      if (parent) rows.push(await orderFact(query, parent, openUnits));
      if (rows.length === 100) {
        yield { rows, cursor: "bulk" };
        rows = [];
      }
      if (!/^gid:\/\/shopify\/Order\/\d+$/.test(row.id)) throw new Error("Invalid Shopify order.");
      parent = row;
      openUnits = 0;
      count += 1;
    }
  }
  if (count !== expectedOrders) throw new Error("Shopify history is incomplete.");
  if (parent) rows.push(await orderFact(query, parent, openUnits));
  yield { rows, cursor: null };
}

async function status(query, id) {
  const { bulkOperation } = await query(STATUS, { id });
  return bulkOperation;
}

module.exports = { start, status, download, batches };
