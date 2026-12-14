const pick = require("lodash/pick");
const ProjectController = require("../../controllers/ProjectController");
const ChartController = require("../../controllers/ChartController");
const { loadDashboardChartBatch } = require("../../modules/dashboardChartBatch");
const { httpError } = require("./auth");
const { sharedProject } = require("./sharedReports");

function displayChart(chart) {
  const view = pick(chart, [
    "id", "project_id", "name", "type", "subType", "configurationVersion", "layout", "dashboardOrder",
    "chartSize", "content", "mode", "render", "preparedDataUpdatedAt", "dateFormat",
    "isTimeseries", "stale", "showGrowth", "invertGrowth", "displayLegend", "defaultRowsPerPage",
    "startDate", "endDate", "timeInterval", "currentEndDate", "fixedStartDate", "ranges",
    "minValue", "maxValue", "onReport", "draft",
  ]);
  view.ChartDatasetConfigs = (chart.ChartDatasetConfigs || []).map((item) => ({
    ...pick(item, ["id", "legend", "datasetColor", "fillColor", "order", "goal", "columnsOrder", "excludedFields"]),
    conditions: (item.conditions || []).filter((condition) => condition.exposed),
  }));
  return view;
}

async function reportView(staff, { projectId, charts }) {
  const shared = await sharedProject(staff, projectId);
  const result = await renderReport(shared, charts, `shopify:${staff.appId}:${staff.shopId}:report:${projectId}`);
  await sharedProject(staff, projectId);
  return result;
}

async function renderReport(shared, charts, viewerScope) {
  const projectId = shared.id;
  const project = await new ProjectController().getReportProject({ id: shared.id, team_id: shared.team_id, ghost: false }, { hydratePreparedData: false });
  const filters = project.DashboardFilters.map((filter) => filter.configuration);
  if (charts === undefined) {
    return {
      ...pick(project, ["id", "name", "dashboardTitle", "description", "layoutOrder", "layoutCustom",
        "reportAppearance", "logo", "logoLink", "backgroundColor", "titleColor", "timezone"]),
      DashboardFilters: project.DashboardFilters.map((filter) => pick(filter, ["id", "configuration", "onReport"])),
      Charts: project.Charts.map(displayChart),
      Team: { showBranding: project.Team.showBranding },
    };
  }

  if (!Array.isArray(charts) || charts.length > 4) throw httpError(400, "Choose up to four charts.");
  for (const request of charts) {
    const chart = project.Charts.find((item) => item.id === request?.chart_id);
    if (!chart) throw httpError(404, "This chart is not in the report.");
    const exposed = chart.ChartDatasetConfigs.flatMap((item) => (item.conditions || [])
      .filter((condition) => condition.exposed).map((condition) => ({ ...condition, cdcId: item.id })));
    const validFilter = (filter) => filter && (
      filters.some((item) => item.type !== "variable" && (item.type || "field") === filter.type
        && (filter.type === "date" ? (!item.charts?.length || item.charts.includes(chart.id)) : item.field === filter.field))
      || exposed.some((item) => item.cdcId === filter.cdcId && item.field === filter.field)
    );
    if (!Array.isArray(request.filters) || !request.filters.every(validFilter)
      || !Object.keys(request.variables || {}).every((key) => filters.some((f) => f.type === "variable" && f.variable === key))) {
      throw httpError(400, "Choose a filter from this report.");
    }
  }
  const results = await loadDashboardChartBatch(projectId, charts, null, new ChartController(), {
    publicProject: project, viewerScope,
  });
  return results.map((item) => item.chart ? { id: item.id, chart: displayChart(item.chart) } : item);
}

module.exports = reportView;
module.exports.renderReport = renderReport;
