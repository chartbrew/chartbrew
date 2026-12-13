const { createHash } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const request = require("../../../modules/safeRequest");

const API_VERSION = "2026-10";
const tokens = new Map();
const requestOptions = {
  method: "POST",
  json: true,
  followRedirect: false,
  timeout: 20000,
  maximumResponseBytes: 4 * 1024 * 1024,
};

function storeDomain(host) {
  const domain = String(host || "").trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/.test(domain)) {
    throw new Error("Enter the store domain, such as my-store.myshopify.com.");
  }
  return domain;
}

async function ownStoreToken(connection, domain, force) {
  if (!connection.username || !connection.password) {
    throw new Error("Enter the Shopify app client ID and secret.");
  }
  const key = createHash("sha256").update(JSON.stringify([
    connection.team_id, domain, connection.username, connection.password,
  ])).digest("hex");
  const saved = tokens.get(key);
  if (!force && saved && saved.expires > Date.now()) return saved.value;

  const result = await request({
    ...requestOptions,
    url: `https://${domain}/admin/oauth/access_token`,
    form: { grant_type: "client_credentials", client_id: connection.username, client_secret: connection.password },
  }).catch(() => null);
  if (!result?.access_token) throw new Error("Check the app credentials and install the app on this store.");
  const ttl = Number(result.expires_in) - 60;
  if (ttl > 0 && connection.id) {
    if (tokens.size >= 128) tokens.delete(tokens.keys().next().value);
    tokens.set(key, { expires: Date.now() + ttl * 1000, value: result.access_token });
  }
  return result.access_token;
}

function retryDelay(cost, attempt) {
  const budget = cost?.throttleStatus;
  const missing = Number(cost?.requestedQueryCost) - Number(budget?.currentlyAvailable);
  const seconds = missing > 0 && budget?.restoreRate > 0 ? missing / budget.restoreRate : 2 ** attempt;
  return Math.min(30000, seconds * 1000) + Math.floor(Math.random() * 150);
}

async function createClient(connection, { saved = false } = {}) {
  const domain = storeDomain(connection.host);
  async function accessToken(rejectedToken) {
    if (connection.authentication?.type === "shopify_installation") {
      if (!saved) throw new Error("Open the saved Shopify connection to test it.");
      // Load after the client module initializes to avoid an auth adapter import cycle.
      // oxlint-disable-next-line global-require
      return require("../../../apps/shopify/auth").offlineToken(connection, rejectedToken);
    }
    return ownStoreToken(connection, domain, Boolean(rejectedToken));
  }
  let token = await accessToken();

  async function query(document, variables = {}) {
    let renewed = false;
    for (let attempt = 0; ; attempt += 1) {
      let result;
      try {
        // oxlint-disable-next-line no-await-in-loop
        result = await request({
          ...requestOptions,
          url: `https://${domain}/admin/api/${API_VERSION}/graphql.json`,
          headers: { "X-Shopify-Access-Token": token },
          body: { query: document, variables },
        });
      } catch (error) {
        if (error.statusCode === 401 && !renewed) {
          renewed = true;
          // oxlint-disable-next-line no-await-in-loop
          token = await accessToken(token);
          continue; // oxlint-disable-line no-continue
        }
        if (attempt < 3 && (error.statusCode === 429 || error.statusCode >= 500)) {
          // oxlint-disable-next-line no-await-in-loop
          await delay(retryDelay(null, attempt));
          continue; // oxlint-disable-line no-continue
        }
        throw new Error("Could not read orders. Check the app's order access and try again.");
      }
      if (result?.errors?.length && attempt < 3
        && result.errors.every((e) => e.extensions?.code === "THROTTLED")) {
        // oxlint-disable-next-line no-await-in-loop
        await delay(retryDelay(result.extensions?.cost, attempt));
        continue; // oxlint-disable-line no-continue
      }
      if (!result?.data || result.errors?.length) {
        const error = new Error("Could not read orders. Check the app's order access and try again.");
        error.accessDenied = result?.errors?.some((item) => item.extensions?.code === "ACCESS_DENIED");
        throw error;
      }
      return result.data;
    }
  }
  if (connection.authentication?.type === "shopify_installation") {
    const { shop } = await query("{ shop { id plan { partnerDevelopment } } }");
    const { assertShopAccess } = require("../../../apps/shopify/billing"); // oxlint-disable-line global-require
    await assertShopAccess({ appId: process.env.CB_SHOPIFY_CLIENT_ID, shopId: shop.id, development: shop.plan.partnerDevelopment });
  }
  return query;
}

module.exports = { API_VERSION, createClient, storeDomain };
