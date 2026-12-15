const BigNumber = require("bignumber.js");
const { DateTime } = require("luxon");

const { salesMetrics, salesReport } = require("./shopify.salesReport");

const METRICS = {
  ...salesMetrics,
  orders_placed: { label: "Orders placed", resource: "orders", date: "createdAt" },
  current_order_value: { label: "Current order value", resource: "orders", date: "createdAt", money: true },
  cancellations: { label: "Cancellations", resource: "orders", date: "cancelledAt" },
  successful_refunds: { label: "Successful refunds", resource: "refunds", date: "processedAt", money: true },
  open_fulfillment: { label: "Open fulfillment backlog", resource: "fulfillment" },
};

function reportOptions(config, zone, now) {
  const metric = Object.hasOwn(METRICS, config.metric) && METRICS[config.metric];
  if (!metric || config.source !== "shopify" || config.resource !== metric.resource
    || !["metric", "rows", "total"].includes(config.mode) || (config.interval && config.interval !== "day")) {
    throw new Error("Select a Shopify report and a supported view.");
  }
  if (Object.hasOwn(salesMetrics, config.metric) && (config.mode === "rows" || (metric.grouped && config.mode !== "metric"))) {
    throw new Error("Select a supported sales view.");
  }
  return { metric, ...reportPeriod(config, zone, now) };
}

function reportPeriod(config, zone, now) {
  const filters = config.filters || {};
  if (Object.entries(filters).some(([k, v]) => !["includeTest", "includeCanceled"].includes(k) || typeof v !== "boolean")) {
    throw new Error("Select valid order filters.");
  }
  const today = DateTime.fromJSDate(now, { zone }).startOf("day");
  const range = config.range || { preset: "last_30_complete_days" };
  let start;
  let end;
  if (range.preset) {
    const days = { last_7_complete_days: 7, last_30_complete_days: 30 }[range.preset];
    if (!Number.isInteger(days)) throw new Error("Select a supported date range.");
    start = today.minus({ days });
    end = today;
  } else {
    if (![range.start, range.end].every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))) {
      throw new Error("Use calendar dates for the report period.");
    }
    start = DateTime.fromISO(range.start, { zone });
    end = DateTime.fromISO(range.end, { zone }).plus({ days: 1 });
  }
  if (!start.isValid || !end.isValid || end <= start || end > today.plus({ days: 1 })
    || end.diff(start, "days").days > 366) throw new Error("Select a valid reporting period of up to one year.");
  return { start, end, filters };
}

function buildReport(orders, config, shop, coverage, now = new Date()) {
  const { start, end, metric, filters } = reportOptions(config, shop.ianaTimezone, now);
  if (Object.hasOwn(salesMetrics, config.metric)) {
    return salesReport(orders, config, shop, coverage, { start, end, metric, filters });
  }
  const previousStart = start.minus({ days: Math.round(end.diff(start, "days").days) });
  const summarize = config.mode !== "rows";
  const current = new Map();
  const previous = new Map();
  const daily = new Map();
  const details = [];
  const money = metric.money;
  const backlog = config.metric === "open_fulfillment";
  const bands = ["Under 24 hours", "24–48 hours", "Over 48 hours"];
  const totals = new Map(bands.map((band) => [band, 0]));
  const currencies = new Set([shop.currencyCode]);
  function recordOrder(order) {
    if ((!filters.includeTest && order.test) || (filters.includeCanceled === false && order.cancelledAt)) return;
    if (backlog) {
      if (order.cancelledAt || !order.openUnits) return;
      const hours = (now.getTime() - Date.parse(order.createdAt)) / 3600000;
      let band = bands[2];
      if (hours < 24) band = bands[0];
      else if (hours <= 48) band = bands[1];
      totals.set(band, totals.get(band) + 1);
      if (!summarize) details.push({
        orderId: order.id, order: order.order, openUnits: order.openUnits, ageBand: band,
        ageHours: Math.max(0, Math.floor(hours)), createdAt: order.createdAt, updatedAt: order.updatedAt,
      });
      return;
    }
    const refund = metric.resource === "refunds";
    const records = refund ? order.refunds : [order];
    records.forEach((row) => {
      const stamp = row[metric.date];
      if (!stamp || (refund && row.status !== "SUCCESS")) return;
      const date = DateTime.fromISO(stamp, { zone: shop.ianaTimezone });
      if (!date.isValid || date < previousStart || date >= end) return;
      const period = date.toISODate();
      const currency = money ? row.currency : "";
      const key = period + currency;
      const value = money ? row[refund ? "amount" : "total"] : 1;
      const bucket = date < start ? previous : current;
      bucket.set(currency, (bucket.get(currency) || new BigNumber(0)).plus(value));
      if (date < start) return;
      if (money) currencies.add(currency);
      daily.set(key, (daily.get(key) || new BigNumber(0)).plus(value));
      if (!summarize) details.push({ id: row.id, orderId: order.id, order: order.order, period, occurredAt: stamp,
        value: Number(value), ...(money && { currency }), paymentStatus: order.paymentStatus, cancelledAt: order.cancelledAt });
    });
  }
  for (const order of orders) recordOrder(order);
  const series = [];
  if (backlog) {
    for (const [ageBand, value] of totals) series.push({ ageBand, value });
  } else {
    for (let day = start; day < end; day = day.plus({ days: 1 })) {
      const period = day.toISODate();
      const complete = day.toMillis() >= Date.parse(coverage.start)
        && day.plus({ days: 1 }).toMillis() <= Date.parse(coverage.end);
      for (const currency of money ? currencies : [""]) {
        const amount = daily.get(period + currency);
        series.push({ period, value: amount?.toNumber() ?? (complete ? 0 : null), ...(money && { currency }), complete });
      }
    }
  }
  if (backlog && !summarize) details.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.orderId.localeCompare(b.orderId));
  const complete = (from, until) => from.toMillis() >= Date.parse(coverage.start) && until.toMillis() <= Date.parse(coverage.end);
  const comparison = [];
  if (summarize && !backlog) {
    for (const currency of new Set([...(money ? [shop.currencyCode] : [""]), ...current.keys(), ...previous.keys()])) {
      const value = complete(start, end) ? current.get(currency) || new BigNumber(0) : null;
      const baseline = complete(previousStart, start) ? previous.get(currency) || new BigNumber(0) : null;
      const difference = value && baseline && value.minus(baseline);
      comparison.push({
        ...(money && { currency }), value: value?.toNumber() ?? null, previous: baseline?.toNumber() ?? null,
        change: difference?.toNumber() ?? null,
        percent: difference && !baseline.isZero() ? difference.times(100).div(baseline).decimalPlaces(1).toNumber() : null,
      });
    }
  }
  let data = summarize ? series : details;
  if (config.mode === "total") {
    data = backlog ? [{ value: [...totals.values()].reduce((sum, value) => sum + value, 0) }]
      : comparison.map(({ currency, value, previous }) => ({ ...(money && { currency }), value, previous }));
  }
  return {
    data,
    metadata: { shopId: shop.id, timeZone: shop.ianaTimezone, currency: shop.currencyCode, coverage,
      ...(!backlog && { complete: complete(start, end) }),
      comparison, previousStart: previousStart.toISODate(), previousEnd: start.minus({ days: 1 }).toISODate(), metric: config.metric, start: start.toISODate(), endExclusive: end.toISODate(),
      ...(metric.resource === "refunds" || backlog ? { basis: "Orders in the imported history" } : {}) },
  };
}

module.exports = { METRICS, buildReport, reportOptions, reportPeriod };
