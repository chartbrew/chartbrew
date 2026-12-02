const { idList, requestedResources } = require("../../accessSummary");
const { currentRequest } = require("../../securityRequestAudit");

function recordToolAccess({ name, userId, teamId, args, outcome, result }) {
  const summary = {
    event: "ai_tool_access",
    timestamp: new Date().toISOString(),
    requestId: currentRequest()?.requestId,
    tool: name,
    userId,
    teamId,
    outcome,
    requested: requestedResources({
      projectId: args.project_id,
      datasetId: args.dataset_id,
      chartId: args.chart_id,
      connectionId: args.connection_id,
      filterId: args.filter_id,
    }),
  };
  if (result) {
    if (Array.isArray(result.rows)) summary.rowCount = result.rows.length;
    if (Array.isArray(result.items)) summary.itemCount = result.items.length;
    if (Array.isArray(result.resources)) summary.resourceCount = result.resources.length;
    if (name === "list_connections") {
      summary.connections = idList(
        (result.connections || [])
          .map((item) => item.id)
          .concat((result.options || []).map((item) => item.connection_id)),
      );
    }
    if (name === "search_datasets")
      summary.datasets = idList((result.datasets || []).map((item) => item.dataset_id));
    if (name === "read_chart_results")
      summary.charts = idList((result.items || []).map((item) => item.chartId));
    if (name === "get_dataset_query") summary.queryReturned = typeof result.query === "string";
    summary.returned = requestedResources({
      projectId: result.project_id,
      datasetId: result.dataset_id,
      chartId: result.chart_id,
      connectionId: result.connection_id,
      filterId: result.filter_id,
    });
  }
  console.info(JSON.stringify(summary)); // oxlint-disable-line no-console
}

module.exports = { recordToolAccess };
