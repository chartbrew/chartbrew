import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { buildReport } = require("../../sources/plugins/shopify/shopify.reports");

const shop = { id: "qa", ianaTimezone: "America/New_York", currencyCode: "GBP" };
const configuration = { source: "shopify", metric: "orders_placed", resource: "orders", mode: "metric",
  range: { start: "2026-11-01", end: "2026-11-01" } };
const coverage = { start: "2026-10-01T04:00:00Z", end: "2026-11-05T05:00:00Z" };
const now = new Date("2026-11-05T06:00:00Z");

describe("Shopify report periods", () => {
  it("keeps both 01:30 readings on the fall-back day and compares complete local days", () => {
    const dates = ["2026-11-01T03:59:59Z", "2026-11-01T05:30:00Z", "2026-11-01T06:30:00Z", "2026-11-02T05:00:00Z"];
    const orders = dates.map((createdAt, id) => ({ id, createdAt, total: "0.10", currency: "GBP", refunds: [] }));
    const result = buildReport(orders, configuration, shop, coverage, now);
    expect(result.data).toEqual([{ period: "2026-11-01", value: 2, complete: true }]);
    expect(result.metadata.comparison[0]).toMatchObject({ value: 2, previous: 1, change: 1, percent: 100 });
    expect(buildReport(orders, configuration, shop, { ...coverage, start: "2026-11-01T04:00:00Z" }, now)
      .metadata.comparison[0].previous).toBeNull();
  });

  it("keeps money by currency and excludes a partial day from comparison totals", () => {
    const a = { id: "a", createdAt: "2026-11-01T05:30:00Z", currency: "GBP", total: "0.10", refunds: [] };
    const orders = [a, { ...a, id: "b", total: "0.20" }, { ...a, id: "c", currency: "EUR", total: "9.99" }];
    const config = { ...configuration, metric: "current_order_value" };
    const result = buildReport(orders, config, shop, coverage, now);
    expect(result.metadata.comparison.map(({ currency, value, percent }) => [currency, value, percent]))
      .toEqual([["GBP", 0.3, null], ["EUR", 9.99, null]]);
    const partial = buildReport(orders, config, shop, { ...coverage, start: a.createdAt }, now);
    expect(partial.data[0].complete).toBe(false);
    expect(partial.metadata.comparison[0].value).toBeNull();
  });

  it("returns the whole period for a KPI, including zero and missing history", () => {
    const config = { ...configuration, mode: "total", range: { start: "2026-11-01", end: "2026-11-03" } };
    const orders = [
      { createdAt: "2026-11-01T06:00:00Z" },
      { createdAt: "2026-11-02T12:00:00Z" },
      { createdAt: "2026-11-02T18:00:00Z", test: true },
    ];
    expect(buildReport(orders, config, shop, coverage, now).data).toEqual([{ value: 2, previous: 0 }]);
    expect(buildReport([], config, shop, coverage, now).data).toEqual([{ value: 0, previous: 0 }]);
    expect(buildReport(orders, config, shop, { ...coverage, start: orders[0].createdAt }, now).data)
      .toEqual([{ value: null, previous: null }]);
  });
});

describe("Shopify sales and destinations", () => {
  const day = "2026-11-01T12:00:00Z";
  const tomorrow = "2026-11-02T12:00:00Z";
  const product = { date: day, reason: "ORDER", action: "ORDER", type: "PRODUCT", amount: "10",
    tax: "2", discount: "2", currency: "GBP", product: "Canvas bag" };
  const order = { createdAt: day, country: "GB", channel: "web", sales: [
    product,
    { ...product, type: "SHIPPING", amount: "3", tax: "0.5", discount: "0" },
    { ...product, type: "GIFT_CARD", amount: "25" },
    { ...product, date: tomorrow, action: "RETURN", reason: "REFUND", amount: "-5", tax: "-1" },
  ] };
  const orders = [order, { createdAt: day, country: null, sales: [] }, { ...order, test: true }];
  function report(metric, mode = "metric", range = configuration.range, data = orders) {
    const resource = metric === "orders_by_destination" ? "destinations" : "sales";
    return buildReport(data, { ...configuration, resource, metric, mode, range }, shop, coverage, now);
  }

  it("assigns reversals to their own day and keeps the original order value for AOV", () => {
    const range = { start: "2026-11-01", end: "2026-11-02" };
    expect(report("total_sales", "metric", range).data.map((row) => row.value)).toEqual([13, -5]);
    expect(report("average_order_value", "total", range).data[0].value).toBe(4);
    expect(report("total_sales", "total", { start: range.end, end: range.end }).data[0])
      .toMatchObject({ value: -5, previous: 13, changePercent: -138.5 });
    expect(report("average_order_value", "total", { start: range.end, end: range.end }).data[0].value).toBeNull();
    expect(report("total_sales", "total").data[0].changePercent).toBeNull();
    expect(report("net_sales", "total", range).data[0].value).toBe(4);
    expect(report("discounts", "total", range).data[0].value).toBe(2);

    const breakdown = Object.fromEntries(report("sales_breakdown", "metric", range).data.map((row) => [row.component, row.value]));
    expect(breakdown).toMatchObject({ "Gross sales": 10, Discounts: -2, "Sales reversals": -4, Shipping: 2.5, Taxes: 1.5 });
    expect(Object.values(breakdown).reduce((sum, amount) => sum + amount, 0)).toBe(8);
    expect(report("product_sales", "metric", range).data).toEqual([{ product: "Canvas bag", value: 4, currency: "GBP" }]);
    expect(report("channel_sales", "metric", range).data).toEqual([{ channel: "Online Store", value: 8, currency: "GBP" }]);
  });

  it("withholds grouped values for missing history and reports zero for a covered empty breakdown", () => {
    for (const metric of ["sales_breakdown", "channel_sales", "product_sales", "orders_by_destination"]) {
      const partial = report(metric, "metric", { start: "2026-09-30", end: "2026-11-01" });
      expect(partial.metadata.complete).toBe(false);
      expect(partial.data.every((row) => row.value === null)).toBe(true);
    }
    expect(report("sales_breakdown", "metric", configuration.range, []).data[0].value).toBe(0);
  });

  it("retains orders with no destination and distinguishes missing access from a missing address", () => {
    expect(report("orders_by_destination").data).toEqual([
      { country: "GB", orders: 1, netSales: 8, currency: "GBP" },
      { country: "Unknown", orders: 1, netSales: 0, currency: "GBP" },
    ]);
    const restricted = [{ createdAt: day, sales: [product] }];
    expect(() => report("orders_by_destination", "metric", configuration.range, restricted)).toThrow("shipping countries");
    expect(report("total_sales", "total", configuration.range, restricted).data[0].value).toBe(10);
    expect(() => report("total_sales", "total", configuration.range, [{ ...order, sales: [{ ...product, currency: "EUR" }] }]))
      .toThrow("one shop currency");
  });
});

describe("Shopify sales import", () => {
  it("reads every agreement and sale when the store restricts shipping addresses", async () => {
    const { enrichSales } = require("../../sources/plugins/shopify/shopify.salesImport");
    const money = { shopMoney: { amount: "2", currencyCode: "GBP" } };
    const sale = (id) => ({ id, actionType: "ORDER", lineType: "PRODUCT", totalAmount: money, totalTaxAmount: money,
      totalDiscountAmountBeforeTaxes: money, lineItem: { title: "Mug" } });
    const page = (ids, cursor) => ({ nodes: ids.map(sale), pageInfo: { hasNextPage: Boolean(cursor), endCursor: cursor } });
    const agreement = (id, sales) => ({ id, sales, reason: "ORDER", happenedAt: "2026-11-01T12:00:00Z" });
    const saleRequests = [];
    const query = async (document, vars) => {
      if (vars.country) throw Object.assign(new Error("Address unavailable"), { accessDenied: true });
      if (vars.saleCursor) {
        saleRequests.push(vars);
        return { order: { agreements: { nodes: [agreement("one", page(["b", "c"]))] } } };
      }
      const next = Boolean(vars.agreementCursor);
      return { nodes: [{ id: "order", sourceName: "web", agreements: {
        edges: [{ cursor: next ? "end" : "first", node: next ? agreement("two", page(["d"])) : agreement("one", page(["a", "b"], "more")) }],
        pageInfo: { hasNextPage: !next, endCursor: next ? "end" : "first" },
      } }] };
    };
    const rows = [{ id: "order" }];
    await enrichSales(query, rows);
    expect(saleRequests).toEqual([{ id: "order", beforeAgreement: null, saleCursor: "more" }]);
    expect(rows[0].sales).toHaveLength(4);
    expect(rows[0].sales[0]).toMatchObject({ type: "PRODUCT", amount: "2", product: "Mug" });
    expect(rows[0]).not.toHaveProperty("country");
  });
});

describe("Shopify template KPIs", () => {
  it.each([["GBP", "£{val}"], ["USD", "${val}"], ["EUR", "€{val}"], ["JPY", "¥{val}"],
    ["CAD", "CA${val}"], ["ZZZ", "ZZZ {val}"]])("formats a %s KPI using the chart formula", async (currencyCode, formula) => {
    const install = require("../../sources/plugins/shopify/shopify.templates");
    const tpl = require("../../sources/plugins/shopify/templates/store-report.json");
    const kpi = tpl.charts.find((chart) => chart.id === "total_sales_kpi");
    const dataset = tpl.datasets.find((item) => item.id === kpi.cdc.datasetTemplateId);
    const hook = await install({ connection: { id: 1 }, project: { id: 2 }, shop: { currencyCode } });
    expect(hook.chartDatasetConfig(kpi.cdc, dataset)).toMatchObject({ formula, legend: "Total sales · 7 days" });
  });

  it.each([[2000, 1000, 100], [0, 1000, -100], [200, -200, 200], [800, null, null], [800, 0, null]])(
    "compares %s with %s", (value, previous, expected) => {
      const { VisualizationEngine } = require("../../visualization/VisualizationEngine");
      const template = require("../../sources/plugins/shopify/templates/store-report.json");
      const kpi = template.charts.find((chart) => chart.id === "total_sales_kpi");
      const options = { ...kpi.cdc, id: 1, formula: "£{val / 100}" };
      const result = new VisualizationEngine({
        chart: { ...kpi.chart, id: 1, type: kpi.type, ChartDatasetConfigs: [options] },
        datasets: [{ data: [{ value, previous }], options }],
      }).render();
      expect(result.configuration.items[0]).toMatchObject({ valueNumber: value / 100, comparison: expected });
    },
  );
});
