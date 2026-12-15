import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { DateTime } from "luxon";
import { testDbManager } from "../helpers/testDbManager.js";
import { getModels } from "../helpers/dbHelpers.js";
import { connectionFactory } from "../factories/connectionFactory.js";
import { teamFactory } from "../factories/teamFactory.js";
import { userFactory } from "../factories/userFactory.js";

const require = createRequire(import.meta.url);
const client = require("../../sources/plugins/shopify/shopify.client");
const { sync, report } = require("../../sources/plugins/shopify/shopify.sync");
const createDashboardFromTemplate = require("../../modules/ai/orchestrator/tools/createDashboardFromTemplate");
const createDataset = require("../../modules/ai/orchestrator/tools/createDataset");
const { sourceRecommendTemplates, sourcePlanDataset, sourcePreviewConfiguration } = require("../../modules/ai/orchestrator/tools/sourceTools");
const zone = "America/New_York";
const day1 = DateTime.now().setZone(zone).minus({ days: 5 }).startOf("day");
const day2 = day1.plus({ days: 1 });
const day3 = day2.plus({ days: 1 });
const shop = { id: "gid://shopify/Shop/123", ianaTimezone: zone, currencyCode: "GBP" };
const page = (nodes, endCursor = null) => ({ nodes, pageInfo: { endCursor, hasNextPage: Boolean(endCursor) } });
const money = (amount) => ({ shopMoney: { amount, currencyCode: "GBP" } });

function order(id, total) {
  return {
    id, name: id, createdAt: day1.toISO(), updatedAt: day3.toISO(), test: false, cancelledAt: null,
    displayFinancialStatus: "PAID", displayFulfillmentStatus: "UNFULFILLED",
    currentTotalPriceSet: money(total), lineItems: page([{ requiresShipping: true, fulfillableQuantity: 1 }]),
    refunds: [],
  };
}

describe("Shopify reporting database", () => {
  let models;
  let connection;
  beforeAll(async () => {
    await testDbManager.start();
    models = await getModels();
  });
  beforeEach(async () => {
    const team = await models.Team.create(teamFactory.build());
    connection = await models.Connection.create(connectionFactory.build({
      team_id: team.id, type: "api", subType: "shopify", host: "qa.myshopify.com",
    }));
  });
  afterEach(() => vi.restoreAllMocks());

  it("installs the requested Shopify period and order filters through the orchestrator", async () => {
    const user = await models.User.create(userFactory.build());
    await models.TeamRole.create({ team_id: connection.team_id, user_id: user.id, role: "teamOwner" });
    const args = { team_id: connection.team_id, user_id: user.id, source_id: "shopify", connection_id: connection.id };
    const { recommendations } = await sourceRecommendTemplates(args);
    const result = await createDashboardFromTemplate({
      ...args,
      template_slug: recommendations[0].slug,
      dashboard: { type: "new", name: "Shopify sales" },
      original_question: "Create a Shopify dashboard for the last 30 days excluding canceled orders",
      report_options: { filters: { includeTest: true } },
    });

    expect(result.charts).toHaveLength(recommendations[0].charts.length);
    const requests = await models.DataRequest.findAll({ where: { connection_id: connection.id } });
    expect(requests).toHaveLength(recommendations[0].datasets.length);
    for (const request of requests) {
      expect(request.configuration).toMatchObject({
        source: "shopify",
        range: { preset: "last_30_complete_days" },
        filters: { includeCanceled: false, includeTest: true },
      });
    }
  });

  it("keeps published coverage and falls back to pages after an incomplete bulk export", async () => {
    const original = order("1", "5.00");
    const bulk = require("../../sources/plugins/shopify/shopify.bulk");
    const query = vi.fn(async (document, vars) => {
      if (document.includes("ReportSales")) return {
        nodes: vars.ids.map((id) => ({ id, agreements: { edges: [], pageInfo: { hasNextPage: false } } })),
      };
      if (document.includes("HistorySize")) return { ordersCount: { count: 1 } };
      if (document.includes("ianaTimezone")) return { shop };
      return { orders: page([original]) };
    });
    vi.spyOn(client, "createClient").mockResolvedValue(query);
    await sync(connection);
    const initial = await models.ShopifySync.findByPk(connection.id);
    const start = vi.spyOn(bulk, "start").mockResolvedValue("bulk-id");
    vi.spyOn(bulk, "status").mockResolvedValue({ status: "COMPLETED", rootObjectCount: 2, fileSize: 0, url: "fixture" });
    vi.spyOn(bulk, "download").mockReturnValue([]);
    await expect(sync(connection, { repair: true, useBulk: true })).rejects.toThrow("incomplete");
    const failed = await models.ShopifySync.findByPk(connection.id);
    expect(failed.publishedRevision).toBe(initial.publishedRevision);
    expect(failed.coverage).toEqual(initial.coverage);
    expect(await sync(connection)).toMatchObject({ method: "pages", bulkUnavailable: true });
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("resumes an interrupted import and reconciles the report from persisted facts", async () => {
    const ordinary = { ...order("order-one", "17.00"), refunds: [{ id: "refund-one" }] };
    const free = { ...order("order-two", "0.00"), cancelledAt: day2.toISO() };
    const successful = { kind: "REFUND", status: "SUCCESS", id: "txn", processedAt: day3.toISO(), amountSet: money("3.00") };
    const payment = { ...successful, id: "pending", status: "PENDING" };
    const testOrders = Array.from({ length: 27 }, (_, i) => ({ ...order(`test-${i}`, "1.00"), test: true }));
    let interrupted = false;
    const query = vi.fn(async (document, vars) => {
      if (document.includes("ReportSales")) return {
        nodes: vars.ids.map((id) => ({ id, agreements: { edges: [], pageInfo: { hasNextPage: false } } })),
      };
      if (document.includes("HistorySize")) return { ordersCount: { count: 29 } };
      if (document.includes("ianaTimezone")) return { shop };
      if (document.includes("RefundPayments")) return { refund: { transactions: page([successful, successful, payment]) } };
      if (!vars.after) return { orders: page([ordinary, ...testOrders.slice(0, 19)], "next") };
      if (!interrupted) {
        interrupted = true;
        throw new Error("Temporary outage");
      }
      return { orders: page([free, ...testOrders.slice(19)]) };
    });
    vi.spyOn(client, "createClient").mockResolvedValue(query);
    await expect(sync(connection)).rejects.toThrow("Temporary outage");
    const saved = await models.ShopifySync.findByPk(connection.id);
    expect(saved.cursor).toBe("next");
    expect(saved.publishedRevision).toBeNull();
    await sync(connection);
    expect(query.mock.calls.filter(([doc, vars]) => doc.includes("ReportOrders") && !vars.after)).toHaveLength(1);
    const config = { source: "shopify", resource: "orders", mode: "metric", metric: "orders_placed",
      range: { start: day1.toISODate(), end: day3.toISODate() } };
    const values = async (overrides) => (await report(connection, { ...config, ...overrides })).data.map((r) => r.value);
    expect(await values({})).toEqual([2, 0, 0]);
    expect(await values({ filters: { includeTest: true } })).toEqual([29, 0, 0]);
    expect(await values({ filters: { includeCanceled: false } })).toEqual([1, 0, 0]);
    expect(await values({ metric: "current_order_value" })).toEqual([17, 0, 0]);
    expect(await values({ metric: "cancellations" })).toEqual([0, 1, 0]);
    expect(await values({ metric: "successful_refunds", resource: "refunds" })).toEqual([0, 0, 3]);
    expect(await values({ metric: "open_fulfillment", resource: "fulfillment" })).toEqual([0, 0, 1]);

    const args = { team_id: connection.team_id, connection_id: connection.id };
    const plan = await sourcePlanDataset({
      ...args,
      question: "Daily Shopify orders including test orders and excluding cancelled orders",
      overrides: { range: config.range },
    });
    const preview = await sourcePreviewConfiguration({ ...args, configuration: plan.configuration });
    expect(preview.rows.map((row) => row.value)).toEqual([28, 0, 0]);
    const dataset = await createDataset({ ...args, name: plan.datasetName, configuration: plan.configuration });
    const request = await models.DataRequest.findByPk(dataset.data_request_id);
    expect(request.configuration).toEqual(plan.configuration);
    expect((await report(connection, request.configuration)).data).toEqual(preview.rows);

    await sync(connection, { repair: true });
    const delta = { ...ordinary, currentTotalPriceSet: money("12.50") };
    query.mockImplementation(async (document, vars) => {
      if (document.includes("ReportSales")) return {
        nodes: vars.ids.map((id) => ({ id, agreements: { edges: [], pageInfo: { hasNextPage: false } } })),
      };
      if (document.includes("HistorySize")) return { ordersCount: { count: 29 } };
      if (document.includes("ianaTimezone")) return { shop };
      if (document.includes("RefundPayments")) return { refund: { transactions: page([successful]) } };
      expect(vars.search).toContain("updated_at:");
      return { orders: page([delta]) };
    });
    await sync(connection);
    expect(await values({ metric: "current_order_value" })).toEqual([12.5, 0, 0]);
    expect(await values({ filters: { includeTest: true } })).toEqual([29, 0, 0]);
    expect(await values({ metric: "successful_refunds", resource: "refunds" })).toEqual([0, 0, 3]);

  });
});
