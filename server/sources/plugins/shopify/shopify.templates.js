const { createHash } = require("node:crypto");
const db = require("../../../models/models");
const { reportOptions } = require("./shopify.reports");

const periodLabels = { last_7_complete_days: "7 days", last_30_complete_days: "30 days" };
const dateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
});

function currencyFormula(currency) {
  const parts = new Intl.NumberFormat("en-US", { style: "currency", currency }).formatToParts(0);
  const symbol = parts.find((part) => part.type === "currency").value;
  return symbol === currency ? `${currency} {val}` : `${symbol}{val}`;
}

async function install({ connection, project, options = {}, transaction, shop }) {
  const stored = shop || (await db.ShopifySync.findByPk(connection.id, { attributes: ["shop"], transaction }))?.shop;
  const currency = (typeof stored === "string" ? JSON.parse(stored) : stored)?.currencyCode;
  const selectedRange = options.range || { preset: "last_7_complete_days" };
  const range = selectedRange.preset ? { preset: selectedRange.preset } : { start: selectedRange.start, end: selectedRange.end };
  const filters = { includeTest: options.filters?.includeTest ?? false, includeCanceled: options.filters?.includeCanceled ?? true };
  const hash = createHash("sha256").update(JSON.stringify({ range, filters })).digest("hex");
  const identity = { connectionId: connection.id, projectId: project.id };
  function key(kind, id) {
    return { ...identity, key: `${kind}-${id}-${hash}` };
  }
  return {
    chartDatasetConfig(cdc, dataset) {
      const config = dataset.dataRequest.configuration;
      const money = config.resource === "sales" && !cdc.columnsOrder;
      const formatted = { ...cdc };
      if (money) {
        if (/^[A-Z]{3}$/.test(currency)) {
          formatted.formula = config.mode === "total" ? currencyFormula(currency) : `${currency} {val}`;
        } else formatted.legend = `${cdc.legend} (shop currency)`;
      }
      if (config.mode !== "total") return formatted;
      const period = periodLabels[range.preset] || dateFormat.formatRange(new Date(range.start), new Date(range.end));
      return { ...formatted, legend: `${formatted.legend} · ${period}` };
    },
    request(dataRequest) {
      const configuration = { ...dataRequest.configuration, range, filters };
      reportOptions(configuration, "UTC", new Date());
      return { ...dataRequest, configuration };
    },
    async existing(kind, id) {
      const item = await db.ShopifyTemplateItem.findOne({ where: key(kind, id), transaction });
      if (!item) return null;
      const resource = kind === "chart" ? db.Chart : db.Dataset;
      const scope = kind === "chart" ? { project_id: project.id } : { team_id: connection.team_id };
      return resource.findOne({ where: { id: item.resourceId, ...scope }, attributes: ["id", "name"], transaction });
    },
    async record(kind, id, resourceId) {
      await db.ShopifyTemplateItem.upsert({ ...key(kind, id), resourceId }, { transaction });
    },
  };
}

module.exports = install;
