import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const path = require.resolve("../../modules/safeRequest");
const original = require.cache[path];
const request = vi.fn();
require.cache[path] = { id: path, filename: path, loaded: true, exports: request };
const source = require("../../sources/plugins/shopify/shopify.plugin");
const execution = require("../../modules/sourceExecution");
const { getSourceForConnection } = require("../../sources");
const connection = {
  host: "fixture-store.myshopify.com",
  username: "test-id",
  password: "test-secret",
  type: "api",
  subType: "shopify",
};

describe("Shopify Orders", () => {
  beforeEach(() => {
    request.mockReset();
    vi.spyOn(execution, "runSourceExecution").mockImplementation((_options, run) => run());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  afterAll(() => {
    vi.restoreAllMocks();
    if (original) require.cache[path] = original;
    else delete require.cache[path];
  });

  it("resolves the branded source and previews order totals in shop currency", async () => {
    expect(getSourceForConnection(connection).backend).toBe(source.backend);
    request.mockResolvedValueOnce({ access_token: "token" }).mockResolvedValueOnce({
      data: { orders: { nodes: [{
        id: "gid://shopify/Order/1", name: "#2001", createdAt: "2026-12-02T06:00:00Z",
        cancelledAt: null, displayFinancialStatus: "PAID",
        currentTotalPriceSet: { shopMoney: { amount: "0.00", currencyCode: "GBP" } },
      }] } },
    });
    const rows = await source.backend.actions.previewOrders({ connection });
    expect(rows).toMatchObject([{ order: "#2001", paymentStatus: "PAID", total: 0, currency: "GBP" }]);
    expect(request.mock.calls[1][0]).toMatchObject({
      followRedirect: false, body: { variables: { first: 25 } },
    });
  });

  it("creates and edits a store connection without hosted app credentials", async () => {
    vi.stubEnv("CB_SHOPIFY_CLIENT_ID", "");
    vi.stubEnv("CB_SHOPIFY_CLIENT_SECRET", "");
    request.mockImplementation(async ({ form }) => form
      ? { access_token: "store-token" }
      : { data: { orders: { nodes: [] } } });

    const saved = await source.backend.prepareConnectionData({ connection });
    const edited = await source.backend.prepareConnectionData({
      existingConnection: { ...saved, id: 42 },
      connection: { name: "Store orders" },
    });
    expect(edited).toMatchObject({ ...connection, name: "Store orders" });
    expect(request.mock.calls[0][0].form).toEqual({
      grant_type: "client_credentials", client_id: connection.username, client_secret: connection.password,
    });
    expect(request.mock.calls[3][0].body.variables).toEqual({ first: 1 });
    expect(source.backend.redactConnection({ connection: edited })).not.toHaveProperty("password");
  });

  it("returns an empty preview when the store has no orders", async () => {
    request.mockResolvedValueOnce({ access_token: "token" }).mockResolvedValueOnce({ data: { orders: { nodes: [] } } });
    const result = await source.backend.previewDataRequest({ connection, dataRequest: {} });
    expect(result.responseData.data).toEqual([]);
  });

  it("rejects partial Shopify responses", async () => {
    request.mockResolvedValueOnce({ access_token: "token" }).mockResolvedValueOnce({
      errors: [{ message: "Access denied" }], data: { orders: { nodes: [] } },
    });
    await expect(source.backend.testConnection({ connection })).rejects.toThrow("Could not read orders");
  });

  it("renews a rejected token once and retries a throttled read without changing its query", async () => {
    vi.useFakeTimers();
    request.mockResolvedValueOnce({ access_token: "expired" })
      .mockRejectedValueOnce(Object.assign(new Error("Expired"), { statusCode: 401 }))
      .mockResolvedValueOnce({ access_token: "renewed" })
      .mockResolvedValueOnce({ errors: [{ extensions: { code: "THROTTLED" } }], extensions: {
        cost: { requestedQueryCost: 20, throttleStatus: { currentlyAvailable: 0, restoreRate: 10 } },
      } }).mockResolvedValueOnce({ data: { orders: { nodes: [] } } });
    const preview = source.backend.actions.previewOrders({ connection });
    await vi.runAllTimersAsync();
    expect(await preview).toEqual([]);
    expect(request).toHaveBeenCalledTimes(5);
    expect(request.mock.calls[4][0].body).toEqual(request.mock.calls[1][0].body);
    expect(request.mock.calls[4][0].headers["X-Shopify-Access-Token"]).toBe("renewed");
  });

  it("keeps project assignment inside the current user's grants", async () => {
    await expect(source.backend.prepareConnectionData({ connection: { ...connection, project_ids: [7] },
      existingConnection: { ...connection, project_ids: [3] }, user: { projects: [3] } })).rejects.toThrow("401");
    expect(request).not.toHaveBeenCalled();
  });

  it("requires fresh credentials when the store changes and strips the saved secret", async () => {
    await expect(source.backend.prepareConnectionData({
      existingConnection: connection, connection: { host: "another-store.myshopify.com" },
    })).rejects.toThrow("client ID and secret");
    expect(source.backend.redactConnection({ connection })).not.toHaveProperty("password");
    expect(request).not.toHaveBeenCalled();
  });

  it("rejects other domains before sending credentials", async () => {
    await expect(source.backend.testConnection({
      connection: { ...connection, host: "shop.myshopify.com.example.com" },
    })).rejects.toThrow("store domain");
    expect(request).not.toHaveBeenCalled();
  });
});
