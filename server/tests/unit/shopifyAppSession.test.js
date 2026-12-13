import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const jwt = require("jsonwebtoken");
const clientId = "0000000000000000000000000000abcd";
const secret = "fixture-app-secret";
const domain = "staff-fixture.myshopify.com";
const requestModule = require.resolve("../../modules/safeRequest");
const originalRequest = require.cache[requestModule];
const readShop = vi.fn();
require.cache[requestModule] = { id: requestModule, filename: requestModule, loaded: true, exports: readShop };
const { staffSession, beginLink } = require("../../apps/shopify/auth");
const runtime = require("@shopify/shopify-api/runtime");
const originalFetch = runtime.abstractFetch;
const request = require("supertest");
const app = require("express")();
require("../../apps/shopify/routes")(app);

function sessionToken(overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  return jwt.sign({ iss: `https://${domain}/admin`, dest: `https://${domain}`, aud: clientId,
    sub: "12", sid: "test-session", iat: now, exp: now + 60, nbf: now - 1, ...overrides }, secret);
}

function exchange(scope, owner) {
  const response = { access_token: "fixture-online", scope: "read_orders", expires_in: 600,
    associated_user_scope: scope, associated_user: { id: 12, account_owner: owner } };
  runtime.setAbstractFetchFunc(vi.fn(async () => new Response(JSON.stringify(response), {
    status: 200, headers: { "Content-Type": "application/json" },
  })));
}

describe("Shopify App Home session", () => {
  beforeEach(() => {
    vi.stubEnv("CB_SHOPIFY_CLIENT_ID", clientId);
    vi.stubEnv("CB_SHOPIFY_CLIENT_SECRET", secret);
    vi.stubEnv("VITE_APP_API_HOST", "https://example.test");
    readShop.mockReset().mockResolvedValue({ data: { shop: { id: "gid://shopify/Shop/23", name: "Test shop", plan: { partnerDevelopment: true } },
      orders: { nodes: [] } } });
  });
  afterEach(() => {
    runtime.setAbstractFetchFunc(originalFetch);
    vi.unstubAllEnvs();
  });
  afterAll(() => {
    if (originalRequest) require.cache[requestModule] = originalRequest;
    else delete require.cache[requestModule];
  });

  it("advertises managed setup only with both Shopify app credentials", async () => {
    const configured = await request(app).get("/apps/shopify/config").expect(200);
    expect(configured.body).toEqual({ clientId });
    vi.stubEnv("CB_SHOPIFY_CLIENT_SECRET", "");
    await request(app).get("/apps/shopify/config").expect(200, { clientId: null });
    await request(app).get("/apps/shopify/home").query({ shop: domain }).expect(503);
    vi.stubEnv("CB_SHOPIFY_CLIENT_SECRET", secret);
    vi.stubEnv("CB_SHOPIFY_CLIENT_ID", "invalid");
    await request(app).get("/apps/shopify/config").expect(200, { clientId: null });
    vi.stubEnv("CB_SHOPIFY_CLIENT_ID", "");
    await request(app).get("/apps/shopify/config").expect(200, { clientId: null });
  });

  it("asks App Bridge for a new session when the token expires before or during exchange", async () => {
    const retry = "X-Shopify-Retry-Invalid-Session-Request";
    const exchangeToken = vi.fn(async () => Response.json({ error: "invalid_subject_token" }, { status: 400 }));
    runtime.setAbstractFetchFunc(exchangeToken);

    await request(app).post("/apps/shopify/reports").expect(401).expect(retry, "1");
    await request(app).post("/apps/shopify/reports")
      .set("Authorization", `Bearer ${sessionToken({ exp: 100 })}`).expect(401).expect(retry, "1");
    await request(app).post("/apps/shopify/reports/view")
      .set("Authorization", `Bearer ${sessionToken()}`).expect(401).expect(retry, "1");
    expect(exchangeToken).toHaveBeenCalledTimes(1);
    expect(readShop).not.toHaveBeenCalled();
  });

  it.each([403, 404])("does not request a new session when Shopify returns %i", async (status) => {
    runtime.setAbstractFetchFunc(vi.fn(async () => Response.json({}, { status })));
    const response = await request(app).post("/apps/shopify/reports")
      .set("Authorization", `Bearer ${sessionToken()}`).expect(status);
    expect(response.headers).not.toHaveProperty("x-shopify-retry-invalid-session-request");
    expect(readShop).not.toHaveBeenCalled();
  });

  it("distinguishes a temporary Shopify failure from denied access during a session check", async () => {
    runtime.setAbstractFetchFunc(vi.fn(async () => new Response("{}", { status: 503 })));
    await expect(staffSession(sessionToken())).rejects.toMatchObject({ status: 503 });
    exchange("read_orders", false);
    readShop.mockRejectedValueOnce(new Error("Request timed out"));
    await expect(staffSession(sessionToken())).rejects.toMatchObject({ status: 503 });
    readShop.mockRejectedValueOnce(Object.assign(new Error("Forbidden"), { statusCode: 403 }));
    await expect(staffSession(sessionToken())).rejects.toMatchObject({ status: 403 });
  });

  it("reads the authenticated shop and honors the staff member's effective access", async () => {
    exchange("read_orders", false);
    const staff = await staffSession(sessionToken());
    expect(staff).toMatchObject({ shopId: "gid://shopify/Shop/23", domain, owner: false, development: true });
    await expect(beginLink(staff, "fixture")).rejects.toMatchObject({ status: 403 });
    exchange("read_products", false);
    await expect(staffSession(sessionToken())).rejects.toMatchObject({ status: 403 });
    expect(readShop).toHaveBeenCalledTimes(1);
  });

  it("lets staff view reports without order access or a staff directory lookup", async () => {
    exchange("read_products", false);
    expect(await staffSession(sessionToken(), { requireOrders: false })).toMatchObject({ owner: false, canManageReports: false, subject: "12" });
    expect(readShop).toHaveBeenCalledTimes(1);
    expect(readShop.mock.lastCall[0].body.query).not.toContain("orders(");
  });

  it("rejects expired sessions, another audience and an inconsistent issuer", async () => {
    exchange("read_orders", true);
    for (const claims of [{ exp: 100 }, { aud: "another-app" }, { iss: "https://other.myshopify.com/admin" }]) {
      await expect(staffSession(sessionToken(claims))).rejects.toMatchObject({ status: 401 }); // oxlint-disable-line no-await-in-loop
    }
    expect(readShop).not.toHaveBeenCalled();
  });
});
