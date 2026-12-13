import { beforeAll, describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { testDbManager } from "../helpers/testDbManager.js";
import { getModels } from "../helpers/dbHelpers.js";
import { connectionFactory } from "../factories/connectionFactory.js";
import { teamFactory } from "../factories/teamFactory.js";

const require = createRequire(import.meta.url);
const { reports } = require("../../sources/plugins/shopify/shopify.sync");

describe("Shopify report capacity", () => {
  let db;
  beforeAll(async () => {
    await testDbManager.start();
    db = await getModels();
  });

  it("serves the three dashboard reports for 10,000 orders from one published import", async () => {
    const team = await db.Team.create(teamFactory.build());
    const connection = await db.Connection.create(connectionFactory.build({
      team_id: team.id, type: "api", subType: "shopify", host: "capacity.myshopify.com",
    }));
    const revision = randomUUID();
    const end = new Date();
    const start = new Date(end - 60 * 86400000);
    await db.ShopifySync.create({ connectionId: connection.id, teamId: team.id, domain: connection.host,
      publishedRevision: revision, coverage: { start, end }, shop: { id: "capacity", currencyCode: "GBP", ianaTimezone: "America/New_York" } });
    for (let offset = 0; offset < 10000; offset += 250) {
      const batch = Array.from({ length: 250 }, (_, index) => {
        const id = offset + index;
        const placedAt = new Date(end - (1 + id % 29) * 86400000);
        return { connectionId: connection.id, revision, orderId: String(id), placedAt, fact: {
          id: String(id), order: `#${id}`, createdAt: placedAt, updatedAt: placedAt, openUnits: id % 3, total: "10.00", currency: "GBP",
        } };
      });
      await db.ShopifyOrderFact.bulkCreate(batch); // oxlint-disable-line no-await-in-loop
    }
    const configs = [["orders", "orders_placed"], ["refunds", "successful_refunds"], ["fulfillment", "open_fulfillment"]]
      .map(([resource, metric]) => ({ source: "shopify", resource, metric, mode: "metric", range: { preset: "last_30_complete_days" } }));
    const run = () => reports(connection, configs);
    expect((await run())[0].metadata.comparison[0].value).toBe(10000);
    const samples = [];
    for (let i = 0; i < 20; i += 1) {
      const begin = performance.now();
      await run(); // oxlint-disable-line no-await-in-loop
      samples.push(performance.now() - begin);
    }
    const p95 = samples.sort((a, b) => a - b)[18];
    process.stdout.write(`Shopify dashboard p95 for 10,000 orders: ${Math.round(p95)} ms\n`);
    expect(p95).toBeLessThan(2000);
  }, 90000);
});
