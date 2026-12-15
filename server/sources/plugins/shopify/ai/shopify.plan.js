const { METRICS, reportOptions, reportPeriod } = require("../shopify.reports");

const breakdowns = {
  sales_breakdown: "component",
  product_sales: "product",
  channel_sales: "channel",
  orders_by_destination: "country",
  open_fulfillment: "ageBand",
};

const metricPatterns = [
  ["average_order_value", /\b(aov|average order value)\b/],
  ["current_order_value", /\bcurrent order value\b/],
  ["open_fulfillment", /\b(unfulfilled|awaiting shipment|waiting to ship|fulfill?ment backlog|open fulfill?ment)\b/],
  ["successful_refunds", /\brefund(s|ed)?\b/],
  ["cancellations", /\bcancell?(ed|ations?)\b/],
  ["orders_by_destination", /\b(countr(y|ies)|destinations?)\b/],
  ["product_sales", /\bproducts?\b/],
  ["channel_sales", /\bchannels?\b/],
  ["sales_breakdown", /\bsales breakdown\b|\bbreakdown of sales\b/],
  ["discounts", /\bdiscounts?\b/],
  ["net_sales", /\bnet sales\b/],
  ["total_sales", /\b(sales|revenue)\b/],
  ["orders_placed", /\borders?\b/],
];

function requestParts(question = "") {
  // The orchestrator appends the original request and may include earlier turns.
  const [task, original] = question.split("\nOriginal user request: ");
  let latest = original || task;
  if (latest.startsWith('{"latestRequest":')) {
    try {
      const { latestRequest } = JSON.parse(latest.split("\n")[0]);
      if (typeof latestRequest === "string") latest = latestRequest;
    } catch {
      latest = task;
    }
  }
  return {
    subject: (original ? task : latest).toLowerCase(),
    text: (original ? [latest, task].join("\n") : latest).toLowerCase(),
  };
}

function requestedRange(text, defaultPreset) {
  const dates = [...new Set(text.match(/\b\d{4}-\d{2}-\d{2}\b/g))];
  if (dates.length === 2) return { start: dates[0], end: dates[1] };
  if (dates.length === 1 && /\bon \d{4}-\d{2}-\d{2}\b/.test(text)) return { start: dates[0], end: dates[0] };
  const days = text.match(/\b(\d+|seven|thirty)[ -]+(?:complete |full )?days?\b/);
  if (days) {
    const count = { seven: "7", thirty: "30" }[days[1]] || days[1];
    return { preset: `last_${count}_complete_days` };
  }
  if (dates.length || /\b(yesterday|today|since|ytd|mtd|(?:last|past|this|previous) (?:\d+ )?(weeks?|months?|quarters?|years?))\b/.test(text)) {
    throw new Error("Specify inclusive start and end dates, or use the last 7 or 30 complete days.");
  }
  return { preset: defaultPreset };
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function resolveOptions(text, options, defaultPreset) {
  const range = options.range === undefined ? requestedRange(text, defaultPreset) : options.range;
  if (options.filters !== undefined && !isObject(options.filters)) {
    throw new Error("Select valid order filters.");
  }
  const filters = {
    includeTest: /\b(includ(?:e|ing)|with) test\b/.test(text),
    includeCanceled: !/\b(exclud(?:e|ing)|without|omit) cancell?ed\b/.test(text),
    ...options.filters,
  };
  if (!isObject(range) || Object.keys(range).some((key) => !(range.preset ? ["preset"] : ["start", "end"]).includes(key))) {
    throw new Error("Choose a preset or supply both dates.");
  }
  reportPeriod({ range, filters }, "UTC", new Date());
  return { range, filters };
}

function prepareReportOptions({ question, options = {} }) {
  if (!isObject(options) || Object.keys(options).some((key) => !["range", "filters"].includes(key))) {
    return { needs_user_input: true, prompt: "Choose a date range and specify whether to include test and canceled orders." };
  }
  try {
    return resolveOptions(requestParts(question).text, options, "last_7_complete_days");
  } catch (error) {
    return { needs_user_input: true, prompt: error.message };
  }
}

function validateConfiguration(configuration) {
  try {
    if (!configuration || !["total", "metric"].includes(configuration.mode)) {
      throw new Error("Select a Shopify summary or a metric.");
    }
    reportOptions(configuration, "UTC", new Date());
    return { valid: true, errors: [] };
  } catch (error) {
    return { valid: false, errors: [error.message] };
  }
}

function chartSpec({ metric, mode }) {
  const total = mode === "total";
  const group = breakdowns[metric];
  const measure = metric === "orders_by_destination" ? "root[].orders" : "root[].value";
  const spec = { title: METRICS[metric].label, yAxis: measure, yAxisOperation: "none" };
  if (total) return { ...spec, type: "kpi", xAxis: measure };
  if (group) return { ...spec, type: "bar", xAxis: `root[].${group}` };
  return { ...spec, type: "line", xAxis: "root[].period", dateField: "root[].period", timeInterval: "day" };
}

function planDataset({ question, overrides = {} }) {
  const { subject: task, text } = requestParts(question);
  const subject = task.replace(/\b(?:includ(?:e|ing)|exclud(?:e|ing)|with(?:out)?|omit) (?:test|cancell?ed)(?: orders?)?\b/g, "");
  const metric = overrides.metric ?? metricPatterns.find(([, pattern]) => pattern.test(subject))?.[0];
  if (!Object.hasOwn(METRICS, metric)) {
    return {
      status: "needs_disambiguation",
      message: "Which Shopify metric do you want?",
      options: Object.entries(METRICS).map(([value, item]) => ({ value, label: item.label })),
    };
  }
  const daily = /\b(daily|per day|by day|over time|trend|each day)\b/.test(subject);
  if (/\b(weekly|monthly|hourly|per (week|month|hour)|by (week|month|hour)|gross sales|inventory|customers?|refund count|how many refunds)\b/.test(subject)
    || (overrides.interval && overrides.interval !== "day")
    || (breakdowns[metric] && daily)
    || (metric === "orders_by_destination" && /\b(sales|revenue)\b/.test(subject))
    || (metric === "product_sales" && /\b(total sales|orders?)\b/.test(subject))
    || (metric === "channel_sales" && /\b(net sales|orders?)\b/.test(subject))) {
    return { status: "unsupported", message: "Choose a supported Shopify report. Trends are available by day. Product sales are net and channel sales are total." };
  }
  const summary = /\b(kpi|total|how many|how much|sum|overall)\b/.test(subject);
  const mode = overrides.mode ?? (summary && !daily && !METRICS[metric].grouped ? "total" : "metric");
  let options;
  try {
    options = resolveOptions(text, overrides, "last_30_complete_days");
  } catch (error) {
    return { status: "needs_more_context", message: error.message, requiredContext: ["range", "filters"] };
  }
  const configuration = { source: "shopify", resource: METRICS[metric].resource, metric, mode, ...options };
  if (mode === "metric" && !breakdowns[metric]) configuration.interval = "day";
  const validation = validateConfiguration(configuration);
  if (!validation.valid) return { status: "unsupported", message: validation.errors[0] };

  return {
    status: "ok",
    source: "shopify",
    datasetName: METRICS[metric].label,
    dataRequest: { template: "shopify", configuration },
    configuration,
    chartSpec: chartSpec(configuration),
  };
}

module.exports = { chartSpec, planDataset, prepareReportOptions, validateConfiguration };
