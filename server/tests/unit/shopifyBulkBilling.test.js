import { describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { batches } = require("../../sources/plugins/shopify/shopify.bulk");
const { accessForShop, partnerSubscription } = require("../../apps/shopify/billing");

describe("Shopify bulk history", () => {
  const parent = { id: "gid://shopify/Order/1", name: "#1", refunds: [],
    currentTotalPriceSet: { shopMoney: { amount: "5.70", currencyCode: "GBP" } } };
  const line = { __parentId: parent.id, requiresShipping: true, fulfillableQuantity: 2 };
  const read = async (rows, count) => {
    const file = Buffer.from(rows.map((row) => JSON.stringify(row)).join("\n"));
    const pages = [];
    for await (const page of batches(vi.fn(), [file.subarray(0, 9), file.subarray(9)], count)) pages.push(page);
    return pages;
  };
  it("joins ordered child rows and validates root count before publishing", async () => {
    expect(await read([parent, line, { ...line, requiresShipping: false }, { ...line, fulfillableQuantity: 0 }], 1)).toMatchObject([{ cursor: null, rows: [{ openUnits: 2 }] }]);
    await expect(read([line], 0)).rejects.toThrow("Invalid Shopify order line");
    await expect(read([parent], 2)).rejects.toThrow("incomplete");
    expect(await read([], 0)).toEqual([{ rows: [], cursor: null }]);
  });
});

describe("Shopify app access", () => {
  const shop = { appId: "test-app", shopId: "test-shop" };
  const now = new Date("2026-01-15T00:00:00Z");
  const currentBillingCycle = { endTime: "2026-02-01T00:00:00Z" };
  it("checks the Partner contract for this app and shop and distinguishes denial from an outage", async () => {
    vi.stubEnv("CB_SHOPIFY_PARTNER_ID", "11");
    vi.stubEnv("CB_SHOPIFY_PARTNER_APP_ID", "22");
    vi.stubEnv("CB_SHOPIFY_PARTNER_TOKEN", "fixture-only");
    vi.stubEnv("CB_SHOPIFY_CLIENT_ID", shop.appId);
    try {
      const send = vi.fn().mockResolvedValue({ data: { activeSubscription: null } });
      expect(await partnerSubscription(shop, send)).toBeNull();
      expect(send.mock.calls[0][0].body.variables).toEqual({ appId: "gid://shopify/App/22", shopId: shop.shopId });
      const contract = { app: { apiKey: shop.appId }, shop: { id: shop.shopId }, currentBillingCycle };
      send.mockResolvedValue({ data: { activeSubscription: contract } });
      expect(await partnerSubscription(shop, send)).toEqual(contract);
      send.mockResolvedValue({ errors: [{ message: "Unavailable" }] });
      await expect(partnerSubscription(shop, send)).rejects.toMatchObject({ status: 503 });
      send.mockResolvedValue({ data: { activeSubscription: { ...contract, shop: { id: "another-shop" } } } });
      await expect(partnerSubscription(shop, send)).rejects.toMatchObject({ status: 503 });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("allows verified development shops and looks up paid access for only the current binding", async () => {
    const partner = vi.fn().mockResolvedValue(null);
    expect(await accessForShop({ ...shop, development: true }, partner, now)).toMatchObject({ state: "development", allowed: true });
    expect(partner).not.toHaveBeenCalled();
    await expect(accessForShop(shop, undefined, now)).rejects.toMatchObject({ status: 503 });
    expect(await accessForShop(shop, partner, now)).toMatchObject({ state: "no_subscription", allowed: false });
    expect(partner).toHaveBeenCalledWith(shop);
    for (const [contract, state, allowed] of [
      [{ currentBillingCycle }, "active", true],
      [{ currentBillingCycle, trialEndsAt: currentBillingCycle.endTime }, "trial", true],
      [{ currentBillingCycle, cancelAtEndOfCycle: true }, "ending", true],
      [{ currentBillingCycle: { endTime: now.toISOString() } }, "expired", false],
    ]) {
      partner.mockResolvedValue(contract);
      expect(await accessForShop(shop, partner, now)).toMatchObject({ allowed, state });
      expect(await accessForShop(shop, partner, now)).toMatchObject({ allowed, state });
    }
  });
});
