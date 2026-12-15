const { METRICS } = require("../shopify.reports");
const protocol = require("../shopify.protocol");
const { chartSpec, planDataset, prepareReportOptions, validateConfiguration } = require("./shopify.plan");

const instructions = [
  "Use source_plan_dataset for one Shopify metric at a time. Preview the returned configuration and keep its chart bindings. Never generate SQL or API routes.",
  "Use overrides.metric from the report list and overrides.mode (metric for daily or grouped data, total for a KPI). Product sales are net, channel sales are total, and destinations count orders by shipping country.",
  "For dashboards use store-report. Pass range and filters in report_options for templates or overrides for individual reports.",
  "Use range.preset last_7_complete_days (dashboard default) or last_30_complete_days (individual report default), or inclusive range.start and range.end in YYYY-MM-DD format, up to 366 days in the store time zone.",
  "Only filters.includeTest (default false) and filters.includeCanceled (default true) are supported. Refunds are successful payments by processing date. Fulfillment is the current backlog by age, independent of the period.",
  "Use reported currency and coverage. Never treat incomplete history or null values as zero. Do not combine currencies or sum daily averages.",
].join("\n");

function listResources() {
  const resources = Object.entries(METRICS).map(([id, metric]) => ({
    id,
    name: metric.label,
    modes: metric.grouped ? ["metric"] : ["metric", "total"],
  }));
  return { source: "shopify", resources };
}

function getCapabilities() {
  return { ...listResources(), instructions };
}

async function previewConfiguration({ connection, configuration, rowLimit = 30 }) {
  const validation = validateConfiguration(configuration);
  if (!validation.valid) return { status: "error", message: validation.errors[0] };

  const { responseData } = await protocol.previewDataRequest({ connection, dataRequest: { configuration } });
  const { data, metadata } = responseData;
  const { timeZone, currency, start, endExclusive, basis, comparison } = metadata;
  const warnings = [];
  if (metadata.refreshFailed) warnings.push("The refresh failed. These results use the last successful import.");
  if (metadata.complete === false) {
    warnings.push("The store history is incomplete for this period.");
  }
  const limit = Math.min(50, Math.max(1, Number.parseInt(rowLimit, 10) || 25));
  return {
    source: "shopify",
    status: "ok",
    rows: data.slice(0, limit),
    rowCount: data.length,
    truncated: data.length > limit,
    metadata: { timeZone, currency, start, endExclusive, basis, comparison: comparison?.slice(0, limit) },
    warnings,
    chartSpec: chartSpec(configuration),
  };
}

async function getSampleData({ connection, resource, rowLimit = 5 }) {
  const plan = planDataset({ overrides: { metric: resource } });
  if (plan.status !== "ok") return { status: "needs_more_context", message: "Select a Shopify metric from source_list_resources." };
  return previewConfiguration({ connection, configuration: plan.configuration, rowLimit });
}

module.exports = {
  getCapabilities,
  getSampleData,
  instructions,
  listResources,
  planDataset,
  prepareReportOptions,
  previewConfiguration,
  validateConfiguration,
};
