const { teamRoles } = require("../../shared/roles.json");
const db = require("../models/models");
const ChartController = require("./ChartController");
const DatasetController = require("./DatasetController");
const ProjectController = require("./ProjectController");
const { listTemplates, loadTemplate } = require("../sources/shared/templates/chartTemplateLoader");
const { buildTemplateLayouts } = require("../sources/shared/templates/chartTemplateLayout");
const { assertSourceServerEnabled } = require("../sources/sourceAvailability");
const { getSourceById } = require("../sources");

function toInt(value) {
  return parseInt(value, 10);
}

function getSelectedIds(requestedIds, availableItems) {
  if (requestedIds === undefined || requestedIds === null) {
    return availableItems.map((item) => item.id);
  }

  return requestedIds;
}

function isProjectAccessible(teamRole, projectId) {
  if (teamRoles.includes(teamRole.role)) {
    return true;
  }

  return (teamRole.projects || []).some((id) => `${id}` === `${projectId}`);
}

function addProjectToList(projectIds, projectId) {
  const currentIds = Array.isArray(projectIds) ? projectIds : [];
  const normalizedProjectId = toInt(projectId);
  if (currentIds.some((id) => `${id}` === `${normalizedProjectId}`)) {
    return currentIds;
  }

  return [...currentIds, normalizedProjectId];
}

function getChartTemplateOptions(chartTemplate) {
  const chartOptions = chartTemplate.chart || {};
  const allowedFields = [
    "displayLegend", "pointRadius", "dataLabels", "startDate", "endDate",
    "dateVarsFormat", "includeZeros", "currentEndDate", "fixedStartDate",
    "timeInterval", "autoUpdate", "mode", "maxValue", "minValue",
    "disabledExport", "onReport", "xLabelTicks", "stacked", "horizontal",
    "showGrowth", "invertGrowth", "layout", "snapshotToken", "isLogarithmic",
    "content", "ranges", "dashedLastPoint", "defaultRowsPerPage",
    "visualization",
  ];

  return allowedFields.reduce((options, field) => {
    if (chartOptions[field] !== undefined) {
      options[field] = chartOptions[field];
    }
    return options;
  }, {});
}

function normalizeVariableName(name) {
  if (typeof name !== "string") return name;
  const match = name.match(/^\{\{([^}]+)\}\}$/);
  return match ? match[1].trim() : name.trim();
}

function applyVariableDefaultsToDataRequest(dataRequest, variableDefaults = {}) {
  if (!dataRequest?.variableBindings || Object.keys(variableDefaults).length === 0) {
    return dataRequest;
  }

  return {
    ...dataRequest,
    variableBindings: dataRequest.variableBindings.map((binding) => {
      const name = normalizeVariableName(binding.name || binding.variableName || "");
      if (variableDefaults[name] === undefined || variableDefaults[name] === null) {
        return binding;
      }

      return {
        ...binding,
        default_value: variableDefaults[name],
      };
    }),
  };
}

class ChartTemplateController {
  constructor() {
    this.chartController = new ChartController();
    this.datasetController = new DatasetController();
    this.projectController = new ProjectController();
  }

  triggerChartUpdates(charts, user) {
    if (process.env.NODE_ENV === "test" || !Array.isArray(charts) || charts.length === 0) {
      return;
    }

    charts.forEach((chart) => {
      setImmediate(() => {
        this.chartController.updateChartData(chart.id, user, {}).catch(() => null);
      });
    });
  }

  list(source) {
    if (source) {
      return listTemplates(getSourceById(source));
    }

    return listTemplates(source);
  }

  get(source, slug) {
    return loadTemplate(getSourceById(source), slug);
  }

  async createFromTemplate(teamId, source, slug, data, user, options = {}) {
    const sourcePlugin = getSourceById(source);
    const template = loadTemplate(sourcePlugin, slug);
    assertSourceServerEnabled(sourcePlugin);
    const normalizedTeamId = toInt(teamId);
    const connectionId = toInt(data.connection_id);

    if (!connectionId) {
      throw new Error("connection_id is required");
    }

    const teamRole = await db.TeamRole.findOne({
      where: { team_id: normalizedTeamId, user_id: user.id },
      transaction: options.transaction,
    });
    if (!teamRole) {
      throw new Error("403");
    }

    const connection = await db.Connection.findOne({
      where: { id: connectionId, team_id: normalizedTeamId },
      transaction: options.transaction,
    });
    if (!connection) {
      throw new Error("404");
    }
    if (
      connection.type !== template.requiredConnection.type
      || connection.subType !== template.requiredConnection.subType
    ) {
      throw new Error("Connection does not match this template source");
    }

    const datasetTemplateIds = getSelectedIds(data.dataset_template_ids, template.datasets);
    const chartTemplateIds = getSelectedIds(data.chart_template_ids, template.charts);
    const availableDatasetIds = template.datasets.map((dataset) => dataset.id);
    const availableChartIds = template.charts.map((chart) => chart.id);

    if (datasetTemplateIds.length === 0) {
      throw new Error("Select at least one dataset template");
    }
    datasetTemplateIds.forEach((datasetId) => {
      if (!availableDatasetIds.includes(datasetId)) {
        throw new Error(`Unknown dataset template ${datasetId}`);
      }
    });
    chartTemplateIds.forEach((chartId) => {
      if (!availableChartIds.includes(chartId)) {
        throw new Error(`Unknown chart template ${chartId}`);
      }
    });

    template.charts
      .filter((chart) => chartTemplateIds.includes(chart.id))
      .forEach((chart) => {
        chart.requiredDatasetIds.forEach((datasetId) => {
          if (!datasetTemplateIds.includes(datasetId)) {
            throw new Error(`Chart ${chart.id} requires dataset ${datasetId}`);
          }
        });
      });

    const transaction = options.transaction || await db.sequelize.transaction();
    try {
      const project = await this.resolveProject({
        teamId: normalizedTeamId,
        dashboard: data.dashboard,
        teamRole,
        user,
        transaction,
      });

      await connection.reload({ transaction, lock: transaction.LOCK.UPDATE });
      if (!teamRoles.includes(teamRole.role) && !connection.project_ids?.includes(project.id)) throw new Error("403");
      if (sourcePlugin.templates?.install && !connection.active) throw new Error("Reconnect the store to add these charts.");
      const install = await sourcePlugin.templates?.install?.({
        connection, project, options: data.report_options, transaction,
      });
      await connection.update({
        project_ids: addProjectToList(connection.project_ids, project.id),
      }, { transaction });

      const datasetMapping = {};
      const selectedDatasets = template.datasets.filter((dataset) => datasetTemplateIds.includes(dataset.id));
      const variableDefaults = data.variable_defaults || data.variableDefaults || {};

      const createdDatasets = await Promise.all(selectedDatasets.map(async (datasetTemplate) => {
        const previous = await install?.existing("dataset", datasetTemplate.id);
        if (previous) {
          datasetMapping[datasetTemplate.id] = previous.id;
          return { template_id: datasetTemplate.id, id: previous.id, name: previous.name };
        }
        const request = applyVariableDefaultsToDataRequest(datasetTemplate.dataRequest, variableDefaults);
        const dataset = await this.datasetController.createWithDataRequests({
          team_id: normalizedTeamId,
          project_ids: [project.id],
          draft: false,
          name: datasetTemplate.name,
          legend: datasetTemplate.name,
          fieldsSchema: datasetTemplate.fieldsSchema || {},
          dataRequests: [{
            ...sourcePlugin.backend.getDefaultDataRequest(),
            ...(install ? install.request(request) : request),
            connection_id: connection.id,
          }],
          main_dr_index: 0,
        }, { transaction });

        await install?.record("dataset", datasetTemplate.id, dataset.id);
        datasetMapping[datasetTemplate.id] = dataset.id;
        return {
          template_id: datasetTemplate.id,
          id: dataset.id,
          name: dataset.name,
        };
      }));

      const selectedCharts = template.charts.filter((chart) => chartTemplateIds.includes(chart.id));
      await project.reload({ transaction, lock: transaction.LOCK.UPDATE });
      const existingCharts = await db.Chart.findAll({
        where: { project_id: project.id },
        attributes: ["id", "layout"],
        transaction, lock: transaction.LOCK.UPDATE,
      });
      const installedCharts = new Map();
      if (install) {
        await Promise.all(selectedCharts.map(async ({ id }) => {
          const previous = await install.existing("chart", id);
          if (previous) installedCharts.set(id, previous);
        }));
      }
      const newCharts = selectedCharts.filter(({ id }) => !installedCharts.has(id));
      const generatedLayouts = buildTemplateLayouts(newCharts, { existingCharts, custom: project.layoutCustom || undefined });
      selectedCharts.sort((a, b) => (a.layoutIntent?.priority ?? 1000) - (b.layoutIntent?.priority ?? 1000));
      const createdCharts = [];
      await selectedCharts.reduce((promise, chartTemplate) => {
        return promise.then(async () => {
          const previous = installedCharts.get(chartTemplate.id);
          if (previous) {
            createdCharts.push({ template_id: chartTemplate.id, id: previous.id, name: previous.name });
            return;
          }
          const chartDatasetConfigs = (chartTemplate.cdcs || [chartTemplate.cdc]).map((cdcTemplate, index) => {
            const datasetId = datasetMapping[cdcTemplate.datasetTemplateId];
            if (!datasetId) {
              throw new Error(`Chart ${chartTemplate.id} requires dataset ${cdcTemplate.datasetTemplateId}`);
            }

            const datasetTemplate = selectedDatasets.find(({ id }) => id === cdcTemplate.datasetTemplateId);
            const cdc = { ...(install?.chartDatasetConfig?.(cdcTemplate, datasetTemplate) || cdcTemplate) };
            delete cdc.datasetTemplateId;
            return {
              ...cdc,
              dataset_id: datasetId,
              order: cdc.order || index + 1,
            };
          });

          const chart = await this.chartController.createWithChartDatasetConfigs({
            project_id: project.id,
            name: chartTemplate.name,
            type: chartTemplate.type,
            subType: chartTemplate.subType || null,
            draft: false,
            public: false,
            shareable: false,
            displayLegend: chartTemplate.chart?.displayLegend ?? true,
            includeZeros: chartTemplate.chart?.includeZeros ?? true,
            timeInterval: chartTemplate.chart?.timeInterval || "month",
            horizontal: chartTemplate.chart?.horizontal || false,
            ...getChartTemplateOptions(chartTemplate),
            visualization: chartTemplate.visualization || chartTemplate.chart?.visualization,
            layout: generatedLayouts[chartTemplate.id] || chartTemplate.chart?.layout,
            chartDatasetConfigs,
          }, user, { transaction, skipBackgroundUpdate: true, preserveLayout: true });

          await install?.record("chart", chartTemplate.id, chart.id);
          createdCharts.push({
            template_id: chartTemplate.id,
            id: chart.id,
            name: chart.name,
          });
        });
      }, Promise.resolve());

      transaction.afterCommit(() => this.triggerChartUpdates(createdCharts, user));
      if (!options.transaction) await transaction.commit();

      return {
        project_id: project.id,
        datasets: createdDatasets,
        charts: createdCharts,
      };
    } catch (error) {
      if (!options.transaction && !transaction.finished) await transaction.rollback();
      throw error;
    }
  }

  async resolveProject({
    teamId, dashboard, teamRole, user, transaction,
  }) {
    if (!dashboard || dashboard.type === "existing") {
      const projectId = dashboard?.project_id;
      if (!projectId) {
        throw new Error("dashboard.project_id is required");
      }

      const project = await db.Project.findOne({
        where: { id: projectId, team_id: teamId },
        transaction,
      });
      if (!project) {
        throw new Error("404");
      }
      if (!isProjectAccessible(teamRole, project.id)) {
        throw new Error("403");
      }

      return project;
    }

    if (dashboard.type !== "new") {
      throw new Error("Unsupported dashboard type");
    }

    const name = dashboard.name || "AI Dashboard";
    return this.projectController.create(user.id, {
      team_id: teamId,
      name,
      ghost: false,
    }, { transaction });
  }
}

module.exports = ChartTemplateController;
