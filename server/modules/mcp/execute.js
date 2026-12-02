const { adminRoles } = require("../../../shared/roles.json");
const { withSourceExecutionContext } = require("../sourceExecution");
const { Op } = require("sequelize");
const db = require("../../models/models");
const DataApiController = require("../../controllers/DataApiController");
const DatasetController = require("../../controllers/DatasetController");
const ChartImageController = require("../../controllers/ChartImageController");
const { canReadDataset, findAccessibleDataset } = require("../dataApiAccess");
const { DataApiError, serializeDataApiResponse } = require("../dataApiResponse");
const { withExecutionDeadline } = require("../dataApiLimits");
const { readWorkspaceActivity } = require("../workspaceContext/workspaceActivityProjection");
const { startRun, completeRun, failRun } = require("../updateAudit");
const { findSourceForConnection } = require("../../sources");
const { isSourceServerEnabled } = require("../../sources/sourceAvailability");
const createTemporaryChart = require("../ai/orchestrator/tools/createTemporaryChart");
const readChartResults = require("../ai/orchestrator/tools/readChartResults");
const { listDashboardFilters, setDashboardFilter, deleteDashboardFilter } = require("../ai/orchestrator/tools/dashboardFilters");
const { verifySavedResult } = require("../ai/orchestrator/runtime/completionCheck");
const { requestedResources, toolResult } = require("../accessSummary");
const { TOOLS } = require("./tools");
const { getFieldValue, selectRows } = require("../../visualization/fieldPath");
const { getDataRecovery } = require("../dataRecovery");

const dataController = new DataApiController();
const datasetController = new DatasetController();
const imageController = new ChartImageController();

function clientLink(path) {
  const host = process.env.VITE_APP_CLIENT_HOST;
  return host && URL.canParse(path, host) ? new URL(path, host).href : null;
}

function requireSourceAccess(access) {
  // Source changes require team administration permission.
  if (!adminRoles.includes(access.role) || !access.allProjects)
    throw new DataApiError("API_KEY_SCOPE_REQUIRED");
}

async function searchWorkspace(
  access,
  { query = "", types = ["dashboard", "chart", "dataset"], limit = 20 },
  signal
) {
  const results = [];
  const name = { [Op.like]: `%${query.replace(/[\\%_]/g, "\\$&")}%` };
  if (types.includes("dashboard")) {
    const projects = await db.Project.findAll({
      attributes: ["id", "name"],
      where: { id: { [Op.in]: access.projectIds }, team_id: access.teamId, ghost: false, name },
      order: [["id", "ASC"]],
      limit,
    });
    results.push(
      ...projects.map((item) => ({
        type: "dashboard",
        id: item.id,
        name: item.name,
        url: clientLink(`/dashboard/${item.id}`),
      }))
    );
  }
  if (types.includes("chart")) {
    const charts = await db.Chart.findAll({
      attributes: ["id", "name", "project_id"],
      where: { project_id: { [Op.in]: access.projectIds }, name },
      include: [
        {
          model: db.Project,
          attributes: ["name"],
          where: { team_id: access.teamId, ghost: false },
          required: true,
        },
      ],
      order: [["id", "ASC"]],
      limit,
    });
    results.push(
      ...charts.map((item) => ({
        type: "chart",
        id: item.id,
        name: item.name,
        dashboard: { id: item.project_id, name: item.Project.name },
        url: clientLink(`/dashboard/${item.project_id}/chart/${item.id}/edit`),
      }))
    );
  }
  if (types.includes("dataset")) {
    // JSON project membership differs between MySQL and Postgres; scan bounded pages, not all rows in memory.
    let cursor = 0;
    let count = 0;
    while (count < limit) {
      signal?.throwIfAborted();
      // Pagination depends on the previous page; parallel reads would load the whole catalog.
      // oxlint-disable-next-line no-await-in-loop
      const page = await db.Dataset.findAll({
        attributes: ["id", "name", "team_id", "project_ids"],
        where: { id: { [Op.gt]: cursor }, team_id: access.teamId, draft: false, name },
        order: [["id", "ASC"]],
        limit: 100,
      });
      for (const item of page.filter((dataset) => canReadDataset(access, dataset))) {
        results.push({
          type: "dataset",
          id: item.id,
          name: item.name,
          url: clientLink(`/datasets/${item.id}`),
        });
        count += 1;
        if (count === limit) break;
      }
      if (page.length < 100) break;
      cursor = page[page.length - 1].id;
    }
  }
  return { items: results.slice(0, limit), truncated: results.length >= limit };
}

async function exploreData(access, args) {
  requireSourceAccess(access);
  if (args.operation === "save" && !access.scopes.includes("datasets:write"))
    throw new DataApiError("API_KEY_SCOPE_REQUIRED");
  if (args.operation === "inspect" && !args.connectionId) {
    const connections = await db.Connection.findAll({
      attributes: ["id", "name", "type", "subType"],
      where: { team_id: access.teamId, name: { [Op.like]: `%${args.search || ""}%` } },
      order: [["id", "ASC"]],
      limit: (args.limit || 20) + 1,
    });
    return {
      truncated: connections.length > (args.limit || 20),
      connections: connections.slice(0, args.limit || 20).map((connection) => {
        const source = findSourceForConnection(connection);
        return {
          id: connection.id,
          name: connection.name,
          source: source?.name || connection.type,
          canExplore: Boolean(
            source && isSourceServerEnabled(source) && source.backend?.exploreReadOnly
          ),
        };
      }),
    };
  }
  if (!args.connectionId) throw new DataApiError("INVALID_REQUEST");
  if (
    args.operation === "save" &&
    (!args.name?.trim() || !args.projectId || !access.projectIds.includes(args.projectId))
  ) {
    throw new DataApiError("INVALID_REQUEST");
  }
  const connection = await db.Connection.findOne({
    where: { id: args.connectionId, team_id: access.teamId },
  });
  if (!connection) throw new DataApiError("RESOURCE_NOT_FOUND");
  const source = findSourceForConnection(connection);
  if (!source || !isSourceServerEnabled(source) || !source.backend?.exploreReadOnly) {
    return {
      status: "unsupported",
      message:
        "Explore this source in Chartbrew and save a dataset first. You can then read it with run_dataset.",
    };
  }
  const preview = await withExecutionDeadline(() =>
    source.backend.exploreReadOnly({ ...args, connection, limit: args.limit || 20 })
  );
  const { dataRequest, ...result } = preview;
  serializeDataApiResponse(result);
  if (args.operation !== "save") return result;
  if (
    !dataRequest ||
    !Array.isArray(result.rows) ||
    !result.rows.length ||
    (result.status && result.status !== "ok")
  ) {
    return {
      ...result,
      status: "not_saved",
      message: "The request did not return usable rows. Check the preview before saving a dataset.",
    };
  }
  const project = await db.Project.findOne({
    where: { id: args.projectId, team_id: access.teamId, ghost: false },
    attributes: ["id"],
  });
  if (!project) throw new DataApiError("RESOURCE_NOT_FOUND");
  const dataset = await db.sequelize.transaction((transaction) =>
    datasetController.createWithDataRequests(
      {
        team_id: access.teamId,
        project_ids: [project.id],
        name: args.name.trim(),
        draft: false,
        dataRequests: [{ ...dataRequest, connection_id: connection.id }],
        main_dr_index: 0,
      },
      { transaction }
    )
  );
  return {
    status: "saved",
    dataset: { id: dataset.id, name: dataset.name, url: clientLink(`/datasets/${dataset.id}`) },
  };
}

async function createPreview(req, args) {
  const access = req.apiKeyAccess;
  requireSourceAccess(access);
  const dataset = await findAccessibleDataset(db, access, access.teamId, args.datasetId);
  if (!dataset) throw new DataApiError("RESOURCE_NOT_FOUND");
  if (
    args.type !== "table" &&
    (!args.yAxis || (!["kpi", "avg", "gauge"].includes(args.type) && !args.xAxis))
  )
    throw new DataApiError("INVALID_REQUEST");
  if (
    (args.minValue !== undefined &&
      args.maxValue !== undefined &&
      args.minValue >= args.maxValue) ||
    args.ranges?.some((range) => range.min >= range.max)
  )
    throw new DataApiError("INVALID_REQUEST");
  const data = await dataController.datasetData({
    id: req.id,
    method: "POST",
    apiKeyAccess: access,
    body: {},
    params: { team_id: String(access.teamId), dataset_id: String(dataset.id) },
  });
  const rows = selectRows(data.body.data, [args.xAxis, args.yAxis]);
  if (!rows.length)
    return {
      result: {
        status: "not_created",
        message: "This dataset has no rows to chart. Check its data and filters first.",
      },
    };
  if (args.type !== "table") {
    const values = rows
      .map((row) => getFieldValue(row, args.yAxis))
      .filter((value) => value != null);
    const countsValues =
      ["count", "count_unique"].includes(args.yAxisOperation) && args.type !== "avg";
    if (
      !values.length ||
      (!countsValues &&
        values.some(
          (value) =>
            !["number", "string"].includes(typeof value) ||
            String(value).trim() === "" ||
            !Number.isFinite(Number(value))
        ))
    ) {
      return {
        result: {
          status: "not_created",
          message: "Select a numeric value field from run_dataset before creating this chart.",
        },
      };
    }
    if (args.xAxis && rows.every((row) => getFieldValue(row, args.xAxis) == null))
      throw new DataApiError("INVALID_REQUEST");
  }
  const { datasetId, includeImage, completionRequirements, ...chartOptions } = args;
  if (chartOptions.type === "bar" && chartOptions.horizontal) chartOptions.type = "horizontalBar";
  const preview = await createTemporaryChart({
    ...chartOptions,
    spec: chartOptions,
    team_id: access.teamId,
    dataset_id: datasetId,
    user_id: access.userId,
    skipSnapshot: true,
  });
  const result = {
    status: "preview",
    chart: {
      id: preview.chart_id,
      name: preview.name,
      type: preview.type,
      url: clientLink(`/previews/${preview.chart_id}`),
    },
    dataset: { id: dataset.id, name: dataset.name, url: clientLink(`/datasets/${dataset.id}`) },
  };
  result.completion_check = await verifySavedResult({
    toolName: "create_temporary_chart",
    args: { ...chartOptions, completion_requirements: completionRequirements || { dashboard_filters: [], unverified: [] } },
    result: preview,
    teamId: access.teamId,
    userId: access.userId,
  });
  if (!result.completion_check?.checks.every((check) => check.status === "verified")) result.status = "partial";
  let image;
  if (includeImage) {
    try {
      const png = await withExecutionDeadline(({ signal }) =>
        imageController.render(
          {
            id: req.id,
            user: { id: access.userId },
            params: { chart_id: String(preview.chart_id), project_id: String(preview.project_id) },
            body: { version: 1, layout: "chartOnly" },
          },
          { signal }
        )
      );
      if (png.length <= 1024 * 1024)
        image = { type: "image", mimeType: "image/png", data: png.toString("base64") };
      else result.imageUnavailable = true;
    } catch (_error) {
      result.imageUnavailable = true;
    }
  }
  return { result, image };
}

async function execute(req, name, args) {
  const access = req.apiKeyAccess;
  if (["read_chart_results", "list_dashboard_filters", "set_dashboard_filter", "delete_dashboard_filter"].includes(name)) {
    if (!access.projectIds.includes(args.projectId)) throw new DataApiError("RESOURCE_NOT_FOUND");
    const payload = {
      team_id: access.teamId,
      user_id: access.userId,
      allowed_project_ids: access.projectIds,
      project_id: args.projectId,
      offset: args.offset,
      filter_id: args.filterId,
      field: args.field,
      label: args.label,
      options: args.options,
      all_label: args.allLabel,
      on_report: args.onReport,
      completion_requirements: args.completionRequirements,
    };
    if (name === "read_chart_results") return { result: await withExecutionDeadline(() => readChartResults(payload)) };
    if (name === "list_dashboard_filters") return { result: await withExecutionDeadline(() => listDashboardFilters(payload)) };
    const result = name === "set_dashboard_filter"
      ? await setDashboardFilter(payload)
      : await deleteDashboardFilter(payload);
    result.completion_check = await verifySavedResult({
      toolName: name, args: payload, result, teamId: access.teamId, userId: access.userId,
    });
    result.status = result.completion_check?.checks.every((check) => check.status === "verified") ? "saved" : "partial";
    return { result };
  }
  if (name === "search_workspace")
    return {
      result: await withExecutionDeadline(({ signal }) => searchWorkspace(access, args, signal)),
    };
  if (name === "explore_data") return { result: await exploreData(access, args) };
  if (name === "create_chart_preview") return createPreview(req, args);
  if (name === "get_workspace_activity") {
    // Always use the effective project IDs, even when the key owner is a team admin.
    return {
      result: await withExecutionDeadline(() =>
        readWorkspaceActivity(
          { ...access, allProjects: false },
          {
            ...args,
            observationLimit: args.limit,
            evaluationLimit: args.limit,
            includeHealth: false,
            includeAlerts: false,
          }
        )
      ),
    };
  }
  const { datasetId, chartId, projectId, ...body } = args;
  const request = {
    id: req.id,
    method: "POST",
    apiKeyAccess: access,
    body,
    params: {
      team_id: String(access.teamId),
      dataset_id: String(datasetId),
      chart_id: String(chartId),
      project_id: String(projectId),
    },
  };
  const response =
    name === "run_dataset"
      ? await dataController.datasetData(request)
      : await dataController.chartData(request);
  return { result: response.body };
}

function callMcpTool(req, name, args) {
  return withSourceExecutionContext({ activity: "mcp", teamId: req.apiKeyAccess.teamId }, () => {
    return executeMcpTool(req, name, args);
  });
}

async function executeMcpTool(req, name, args) {
  const access = req.apiKeyAccess;
  const definition = TOOLS.find((item) => item.name === name);
  const summary = {
    tool: name,
    requested: requestedResources(args),
    operation: name === "explore_data" && ["inspect", "preview", "save"].includes(args.operation) ? args.operation : undefined,
    requestId: req.id,
    userId: access.userId,
    oauthGrantId: access.oauthGrantId,
  };
  const trace = await startRun({
    triggerType: "mcp",
    entityType: "mcp_tool",
    apiKeyId: access.oauthGrantId ? null : access.apiKeyId,
    teamId: access.teamId,
    summary,
  });
  try {
    if (!definition || !access.scopes.includes(definition.scope))
      throw new DataApiError("API_KEY_SCOPE_REQUIRED");
    const { result, image } = await execute(req, name, args);
    if (access.teamName) result.team = { id: access.teamId, name: access.teamName };
    const response = {
      content: [{ type: "text", text: `${name}: ${result.status || "complete"}.` }],
      structuredContent: { result },
    };
    if (image) response.content.push(image);
    const { bytes } = serializeDataApiResponse(response);
    await completeRun(trace, {
      status: "success",
      summary: {
        ...summary,
        ownerTeamId: access.teamId,
        outcome: ["saved", "partial", "unsupported", "not_saved", "not_created", "invalid", "preview", "needs_structured_data", "ok"].includes(result.status) ? result.status : "complete",
        responseBytes: bytes,
        ...toolResult(name, result, image),
      },
    });
    return response;
  } catch (error) {
    const recovery = getDataRecovery(error);
    const safe =
      error instanceof DataApiError
        ? error
        : new DataApiError(
            error?.code === "EXECUTION_TIMEOUT" ? "EXECUTION_TIMEOUT" : "DATA_UNAVAILABLE",
            { cause: error }
          );
    await failRun(trace, safe, {
      stage: "mcp",
      summary: { ...summary, errorCode: recovery?.code || safe.code },
    });
    if (recovery) {
      let url = null;
      if (recovery.action === "dataset" && recovery.datasetId)
        url = clientLink(`/datasets/${recovery.datasetId}`);
      else if (recovery.action === "connection" && recovery.connectionId)
        url = clientLink(`/connections/${recovery.connectionId}`);
      return {
        isError: true,
        content: [
          { type: "text", text: `${recovery.code}: ${recovery.message}${url ? ` ${url}` : ""}` },
        ],
        structuredContent: { result: { status: "failed", recovery: { ...recovery, url } } },
      };
    }
    return { isError: true, content: [{ type: "text", text: `${safe.code}: ${safe.message}` }] };
  }
}

module.exports = { callMcpTool };
