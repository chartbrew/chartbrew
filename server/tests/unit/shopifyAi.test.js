import { afterEach, describe, expect, it, vi } from "vitest";

const db = require("../../models/models");
const { getSourceById } = require("../../sources");
const { METRICS } = require("../../sources/plugins/shopify/shopify.reports");
const protocol = require("../../sources/plugins/shopify/shopify.protocol");
const listConnections = require("../../modules/ai/orchestrator/tools/listConnections");
const { sourcePlanDataset } = require("../../modules/ai/orchestrator/tools/sourceTools");
const createDashboardFromTemplate = require("../../modules/ai/orchestrator/tools/createDashboardFromTemplate");
const { getQueryGenerationSourceIds, getTemplateSourceIds } = require("../../modules/ai/orchestrator/sourceSupport");

const ai = getSourceById("shopify").backend.ai;
const connection = { id: 42, team_id: 7, active: true, type: "api", subType: "shopify", name: "Store" };
const base = { team_id: 7, user_id: 3, connection_id: 42, source_id: "shopify" };

describe("Shopify orchestrator", () => {
  afterEach(() => vi.restoreAllMocks());

  it("routes Shopify connections to report planning and templates", async () => {
    vi.spyOn(db.TeamRole, "findOne").mockResolvedValue({ role: "teamOwner" });
    vi.spyOn(db.Connection, "findAll").mockResolvedValue([connection]);
    const result = await listConnections({ ...base, provider: "Shopify", capability: "tools" });
    expect(result.connections).toMatchObject([{
      source_id: "shopify", discovery_tool: "source_get_capabilities", planning_tool: "source_plan_dataset",
    }]);
    expect(getTemplateSourceIds()).toContain("shopify");
    expect(getQueryGenerationSourceIds()).not.toContain("shopify");
  });

  it.each([
    ["Daily sales", "total_sales", "line", "period"],
    ["How much were net sales?", "net_sales", "kpi", "value"],
    ["Daily discounts", "discounts", "line", "period"],
    ["Average order value over time", "average_order_value", "line", "period"],
    ["Sales breakdown", "sales_breakdown", "bar", "component"],
    ["Top products by net sales", "product_sales", "bar", "product"],
    ["Total sales by channel", "channel_sales", "bar", "channel"],
    ["Orders by shipping country", "orders_by_destination", "bar", "country"],
    ["How many orders were placed?", "orders_placed", "kpi", "value"],
    ["Current order value", "current_order_value", "line", "period"],
    ["Daily cancelled orders", "cancellations", "line", "period"],
    ["How much was refunded?", "successful_refunds", "kpi", "value"],
    ["Orders waiting to ship", "open_fulfillment", "bar", "ageBand"],
  ])("maps %s to the report fields", (question, metric, type, field) => {
    const plan = ai.planDataset({ question });
    expect(plan.status).toBe("ok");
    expect(plan.configuration).toMatchObject({ source: "shopify", resource: METRICS[metric].resource, metric });
    expect(plan.chartSpec).toMatchObject({
      type, xAxis: `root[].${field}`, yAxis: field === "country" ? "root[].orders" : "root[].value", yAxisOperation: "none",
    });
    expect(plan.dataRequest).toEqual({ template: "shopify", configuration: plan.configuration });
  });

  it("uses the latest dates and filters when the model shortens a follow-up", async () => {
    vi.spyOn(db.Connection, "findByPk").mockResolvedValue(connection);
    const result = await sourcePlanDataset({
      ...base,
      question: "Daily orders",
      original_question: JSON.stringify({
        latestRequest: "Use the last 7 complete days including test orders and excluding canceled orders",
        previousRequests: ["Show refunds for the last 30 days"],
      }),
    });
    expect(result.configuration).toMatchObject({
      metric: "orders_placed", range: { preset: "last_7_complete_days" }, filters: { includeTest: true, includeCanceled: false },
    });
  });

  it("preserves dashboard defaults, explicit dates and filter overrides", () => {
    expect(ai.prepareReportOptions({})).toEqual({
      range: { preset: "last_7_complete_days" }, filters: { includeTest: false, includeCanceled: true },
    });
    const range = { start: "2025-01-01", end: "2025-01-31" };
    expect(ai.prepareReportOptions({ question: "From 2025-01-01 to 2025-01-31" }).range).toEqual(range);
    expect(ai.prepareReportOptions({ options: { range, filters: { includeCanceled: false } } })).toEqual({
      range, filters: { includeTest: false, includeCanceled: false },
    });
  });

  it("asks for valid dates before creating any dashboard", async () => {
    vi.spyOn(db.Connection, "findByPk").mockResolvedValue(connection);
    const result = await createDashboardFromTemplate({
      ...base, dashboard: { type: "new" }, template_slug: "store-report",
      report_options: { range: { start: "2025-02-30", end: "2025-03-04" } },
    });
    expect(result.needs_user_input).toBe(true);
    expect(result.prompt).toContain("valid reporting period");
  });

  it("does not invent reports, unsupported groupings or filters", () => {
    expect(ai.planDataset({ question: "Show Shopify metrics" }).status).toBe("needs_disambiguation");
    expect(ai.planDataset({ question: "Monthly sales" }).status).toBe("unsupported");
    expect(ai.planDataset({ question: "Show sales by country" }).status).toBe("unsupported");
    expect(ai.planDataset({ question: "Orders in the last 90 days" }).status).toBe("needs_more_context");
    expect(ai.planDataset({ question: "Orders", overrides: { filters: { paid: true } } }).status).toBe("needs_more_context");
    expect(ai.planDataset({ question: "Orders", overrides: { mode: "rows" } }).status).toBe("unsupported");
  });

  it("keeps empty averages distinct from incomplete history", async () => {
    vi.spyOn(protocol, "previewDataRequest").mockResolvedValue({
      responseData: { data: [{ value: null, complete: true }], metadata: { complete: true } },
    });
    const { configuration } = ai.planDataset({ question: "Daily average order value" });
    const preview = await ai.previewConfiguration({ connection, configuration });
    expect(preview.warnings).toEqual([]);
    expect(preview.rows[0].value).toBeNull();
  });

  it("reports incomplete and stale data without exposing store identifiers or raw orders", async () => {
    const preview = vi.spyOn(protocol, "previewDataRequest").mockResolvedValue({
      responseData: {
        data: [{ value: null }, { value: 42 }],
        metadata: { shopId: "private", storeDomain: "private", currency: "GBP", complete: false, refreshFailed: true },
      },
    });
    const { configuration } = ai.planDataset({ question: "Daily sales" });
    const result = await ai.previewConfiguration({ connection, configuration, rowLimit: 1 });
    expect(result).toMatchObject({ rows: [{ value: null }], truncated: true, rowCount: 2, metadata: { currency: "GBP" } });
    expect(result.warnings).toHaveLength(2);
    expect(JSON.stringify(result)).not.toContain("private");
    expect((await ai.previewConfiguration({ connection, configuration: {} })).status).toBe("error");
    expect(preview).toHaveBeenCalledTimes(1);
  });
});
