// Only include identifiers from Chartbrew contracts. Source rows and tool arguments can contain secrets.
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function resourceId(value) {
  if (Number.isSafeInteger(value) && value > 0) return value;
  if (typeof value !== "string") return undefined;
  if (UUID.test(value)) return value;
  if (/^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value))) return Number(value);
  return undefined;
}

function requestedResources(args) {
  const ids = {};
  for (const key of ["projectId", "chartId", "datasetId", "connectionId", "filterId"]) {
    const id = resourceId(args[key]);
    if (id !== undefined) ids[key] = id;
  }
  return ids;
}

function idList(ids) {
  const unique = [...new Set(ids.map(resourceId).filter((id) => id !== undefined))];
  // UpdateRun retains ten entries per array.
  return { ids: unique.slice(0, 10), count: unique.length, incomplete: unique.length > 10 };
}

function dataResult(kind, body) {
  if (kind === "chart") {
    const results = body.results || [];
    return {
      contentKind: "chart_results",
      resultCount: results.length,
      rowCount: results.reduce((sum, result) => sum + (result.rows?.length || 0), 0),
    };
  }
  return {
    contentKind: "dataset_data",
    rowCount: Array.isArray(body.data) ? body.data.length : null,
  };
}

function toolResult(name, result, image) {
  switch (name) {
    case "search_workspace": {
      const resources = {};
      for (const kind of ["dashboard", "chart", "dataset"]) {
        resources[kind] = idList(
          result.items.filter((item) => item.type === kind).map((item) => item.id),
        );
      }
      return {
        contentKind: "metadata",
        resources,
        resultCount: result.items.length,
        truncated: result.truncated,
      };
    }
    case "explore_data":
      if (result.connections)
        return {
          contentKind: "metadata",
          connections: idList(result.connections.map((item) => item.id)),
          resultCount: result.connections.length,
          truncated: result.truncated,
        };
      if (Array.isArray(result.rows))
        return { contentKind: "sample_rows", rowCount: result.rows.length };
      if (result.dataset)
        return { contentKind: "saved_dataset", datasetId: resourceId(result.dataset.id) };
      if (Array.isArray(result.resources))
        return {
          contentKind: "schema",
          resultCount: result.resources.length,
          truncated: result.truncated,
        };
      return { contentKind: "status" };
    case "read_chart_results":
      return {
        contentKind: "chart_summaries",
        charts: idList(result.items.map((item) => item.chartId)),
        resultCount: result.items.length,
        truncated: result.truncated,
        rowCount: result.items.reduce(
          (sum, item) => sum + (item.tables || []).reduce((n, table) => n + table.values.length, 0),
          0,
        ),
      };
    case "get_workspace_activity": {
      const items = [...result.changes, ...result.evaluations];
      return {
        contentKind: "metric_activity",
        resultCount: items.length,
        projects: idList(items.map((item) => item.project?.id)),
        charts: idList(items.map((item) => item.chart?.id)),
        monitors: idList(items.map((item) => item.monitorId)),
        truncated: result.coverage.truncated,
      };
    }
    case "list_dashboard_filters":
      return {
        contentKind: "filter_metadata",
        filters: idList(result.filters.map((item) => item.id)),
        fieldCount: result.fields.length,
      };
    case "set_dashboard_filter":
    case "delete_dashboard_filter":
      return {
        contentKind: "filter_change",
        filterId: resourceId(result.filter_id),
        removed: result.removed,
      };
    case "create_chart_preview":
      return {
        contentKind: "chart_preview",
        chartId: resourceId(result.chart?.id),
        imageIncluded: Boolean(image),
      };
    case "run_dataset":
      return dataResult("dataset", result);
    case "get_chart_data":
      return dataResult("chart", result);
    default:
      return { contentKind: "unclassified" };
  }
}

module.exports = { dataResult, idList, requestedResources, toolResult };
