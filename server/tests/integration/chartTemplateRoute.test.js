import {
  beforeAll, describe, expect, it,
} from "vitest";
import request from "supertest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "module";

import { createTestApp } from "../helpers/testApp.js";
import { getModels } from "../helpers/dbHelpers.js";
import { testDbManager } from "../helpers/testDbManager.js";
import { generateTestToken } from "../helpers/authHelpers.js";
import { userFactory } from "../factories/userFactory.js";
import { teamFactory } from "../factories/teamFactory.js";
import { projectFactory } from "../factories/projectFactory.js";
import { connectionFactory } from "../factories/connectionFactory.js";

const require = createRequire(import.meta.url);

async function seedStripeTemplateSetup(models) {
  const user = await models.User.create(userFactory.build());
  const team = await models.Team.create(teamFactory.build());
  const project = await models.Project.create(projectFactory.build({
    team_id: team.id,
    ghost: false,
  }));

  await models.TeamRole.create({
    team_id: team.id,
    user_id: user.id,
    role: "teamOwner",
    projects: [project.id],
  });

  const connection = await models.Connection.create(connectionFactory.build({
    team_id: team.id,
    project_ids: [],
    type: "api",
    subType: "stripe",
    host: "https://api.stripe.com/v1",
    authentication: {
      type: "basic_auth",
      user: "sk_test_123",
      pass: "",
    },
    options: [],
  }));

  const token = generateTestToken({
    id: user.id,
    email: user.email,
    name: user.name,
  });

  return {
    user,
    team,
    project,
    connection,
    token,
  };
}

async function seedJiraTemplateSetup(models) {
  const seeded = await seedStripeTemplateSetup(models);
  const connection = await models.Connection.create(connectionFactory.build({
    team_id: seeded.team.id,
    project_ids: [],
    type: "jira",
    subType: "jira",
    host: "https://chartbrew.atlassian.net",
    authentication: {
      type: "api_token",
      email: "raz@example.com",
      apiToken: "token",
    },
    options: {
      jira: {
        siteUrl: "https://chartbrew.atlassian.net",
      },
    },
  }));

  return {
    ...seeded,
    connection,
  };
}

describe("ChartTemplateRoute", () => {
  let app;
  let models;

  beforeAll(async () => {
    if (!testDbManager.getSequelize()) {
      await testDbManager.start();
    }

    app = await createTestApp();
    const chartTemplateRoute = require("../../api/ChartTemplateRoute.js");
    chartTemplateRoute(app);
    models = await getModels();
  });

  it("lists built-in Stripe templates", async () => {
    const seeded = await seedStripeTemplateSetup(models);

    const response = await request(app)
      .get(`/team/${seeded.team.id}/chart-templates?source=stripe`)
      .set("Authorization", `Bearer ${seeded.token}`)
      .expect(200);

    expect(response.body[0].slug).toBe("core-revenue");
    expect(response.body[0].datasets.length).toBeGreaterThan(0);
    expect(response.body[0].charts.length).toBeGreaterThan(0);
  });

  it("adds only the selected Shopify charts, keeps filters, and reuses them on repeated setup", async () => {
    const { team, project, token } = await seedStripeTemplateSetup(models);
    const connection = await models.Connection.create(connectionFactory.build({
      type: "api", subType: "shopify", host: "report-test.myshopify.com", team_id: team.id,
    }));
    const add = (chartIds = ["orders_placed"], datasetIds = ["orders_placed"]) => request(app).post(`/team/${team.id}/chart-templates/shopify/store-report/create`)
      .set("Authorization", `Bearer ${token}`).send({
        connection_id: connection.id, dashboard: { type: "existing", project_id: project.id },
        dataset_template_ids: datasetIds, chart_template_ids: chartIds,
        report_options: { range: { preset: "last_30_complete_days" }, filters: { includeCanceled: false } },
      }).expect(200);
    const first = await add();
    expect((await add()).body).toEqual(first.body);
    expect(first.body.charts).toHaveLength(1);
    expect(await models.Chart.count({ where: { project_id: project.id } })).toBe(1);
    const requests = await models.DataRequest.findAll({ where: { connection_id: connection.id } });
    expect(requests).toHaveLength(1);
    expect(requests[0].configuration).toMatchObject({ metric: "orders_placed",
      range: { preset: "last_30_complete_days" }, filters: { includeCanceled: false } });
    const original = await models.Chart.findByPk(first.body.charts[0].id);
    const extended = await add(["orders_placed", "cancellations"], ["orders_placed", "cancellations"]);
    const additional = extended.body.charts.find(({ template_id }) => template_id === "cancellations");
    expect((await models.Chart.findByPk(additional.id)).layout.lg).toEqual([0, 2, 6, 2]);
    expect((await original.reload()).layout.lg).toEqual([0, 0, 6, 2]);
  });

  it("places the full Shopify Store report on the requested dashboard", async () => {
    const { team, project, token } = await seedStripeTemplateSetup(models);
    const connection = await models.Connection.create(connectionFactory.build({
      team_id: team.id, type: "api", subType: "shopify", host: "store-report.myshopify.com",
    }));
    const response = await request(app).post(`/team/${team.id}/chart-templates/shopify/store-report/create`)
      .set("Authorization", `Bearer ${token}`)
      .send({ connection_id: connection.id, dashboard: { type: "existing", project_id: project.id } })
      .expect(200);

    expect(response.body.project_id).toBe(project.id);
    const charts = await models.Chart.findAll({ where: { project_id: project.id } });
    expect(charts).toHaveLength(15);
    const kpis = charts.filter((chart) => chart.type === "kpi");
    expect(kpis.map((chart) => chart.name).sort()).toEqual(["Average order value", "Awaiting shipment", "Canceled orders", "Orders placed", "Total sales"]);
    expect(kpis.filter((chart) => chart.name !== "Canceled orders").map((chart) => chart.layout.lg).sort((a, b) => a[0] - b[0])).toEqual([
      [0, 0, 3, 1], [3, 0, 3, 1], [6, 0, 3, 1], [9, 0, 3, 1],
    ]);
    const orderKpi = kpis.find((chart) => chart.name === "Orders placed");
    const cdc = await models.ChartDatasetConfig.findOne({ where: { chart_id: orderKpi.id } });
    expect(cdc.legend).toBe("Orders · 7 days");
    expect((await models.DataRequest.findOne({ where: { dataset_id: cdc.dataset_id } })).configuration.mode).toBe("total");
    expect(charts.map((chart) => chart.name)).toEqual(expect.arrayContaining([
      "Current order value by day", "Daily cancellations",
    ]));
  });

  it("erases derived Shopify reports and keeps the saved chart definition", async () => {
    const { team, user, project, token } = await seedStripeTemplateSetup(models);
    const connection = await models.Connection.create(connectionFactory.build({ team_id: team.id, host: "erase.myshopify.com", type: "api", subType: "shopify" }));
    const response = await request(app).post(`/team/${team.id}/chart-templates/shopify/store-report/create`)
      .set("Authorization", `Bearer ${token}`).send({ connection_id: connection.id, dashboard: { type: "existing", project_id: project.id },
        dataset_template_ids: ["orders_placed"], chart_template_ids: ["orders_placed"] }).expect(200);
    const chart = await models.Chart.unscoped().findByPk(response.body.charts[0].id);
    const dataRequest = await models.DataRequest.findOne({ where: { connection_id: connection.id } });
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "shopify-erasure-"));
    const cache = require("../../modules/runtimeCache");
    const values = new Map();
    const original = cache.store;
    cache.store = { get: async (key) => values.get(key), set: async (key, val) => values.set(key, val),
      del: async (key) => values.delete(key), hgetall: async (key) => values.get(key) || {} };
    try {
      const requests = require("../../controllers/DataRequestCacheController");
      await requests.create(dataRequest.id, { rows: ["order"] });
      values.set(cache.registryKey("chart", chart.id), { "chart-variant": "1" });
      values.set("chart-variant", "order");
      await chart.update({ preparedData: ["order"] });
      expect((await models.Chart.unscoped().findByPk(chart.id)).preparedData).toEqual(["order"]);
      await project.update({ currentSnapshot: "uploads/snapshots/snap-example.png" });
      await fs.mkdir(path.join(root, "uploads/snapshots"), { recursive: true });
      await fs.mkdir(path.join(root, ".cache"));
      const image = path.join(root, project.currentSnapshot);
      const file = path.join(root, ".cache", `chart-${chart.id}.txt`);
      await fs.writeFile(image, "fixture");
      await fs.writeFile(file, "fixture");
      await models.ChartCache.create({ chart_id: chart.id, user_id: user.id, filePath: file });
      await require("../../apps/shopify/invalidate")(connection.id, root);
      expect((await models.Chart.unscoped().findByPk(chart.id)).preparedData).toBeNull();
      expect((await project.reload()).currentSnapshot).toBeNull();
      expect(await requests.findLast(dataRequest.id)).toBe(false);
      expect(values.size).toBe(0);
      await expect(fs.stat(image)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(fs.stat(file)).rejects.toMatchObject({ code: "ENOENT" });
      expect(await models.ChartCache.count({ where: { chart_id: chart.id } })).toBe(0);
    } finally {
      cache.store = original;
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("lists all built-in templates with connection requirements", async () => {
    const seeded = await seedStripeTemplateSetup(models);

    const response = await request(app)
      .get(`/team/${seeded.team.id}/chart-templates`)
      .set("Authorization", `Bearer ${seeded.token}`)
      .expect(200);

    expect(response.body.some((template) => template.slug === "core-revenue")).toBe(true);
    expect(response.body[0].requiredConnection).toEqual(expect.objectContaining({
      type: expect.any(String),
      subType: expect.any(String),
    }));
  });

  it("creates selected datasets and charts in an existing dashboard", async () => {
    const seeded = await seedStripeTemplateSetup(models);

    const response = await request(app)
      .post(`/team/${seeded.team.id}/chart-templates/stripe/core-revenue/create`)
      .set("Authorization", `Bearer ${seeded.token}`)
      .send({
        connection_id: seeded.connection.id,
        dashboard: { type: "existing", project_id: seeded.project.id },
        dataset_template_ids: ["payment_intents", "customers"],
        chart_template_ids: ["payment-volume", "new-customers"],
      })
      .expect(200);

    expect(response.body.project_id).toBe(seeded.project.id);
    expect(response.body.datasets).toHaveLength(2);
    expect(response.body.charts).toHaveLength(2);

    const datasets = await models.Dataset.findAll({
      where: { team_id: seeded.team.id },
      include: [{ model: models.DataRequest }],
    });
    const charts = await models.Chart.findAll({
      where: { project_id: seeded.project.id },
      include: [{ model: models.ChartDatasetConfig }],
    });
    const refreshedConnection = await models.Connection.findByPk(seeded.connection.id);

    expect(datasets).toHaveLength(2);
    expect(datasets[0].project_ids).toEqual([seeded.project.id]);
    expect(datasets[0].DataRequests[0].template).toBe("stripe");
    expect(datasets[0].DataRequests[0].offset).toBe("starting_after");
    expect(charts).toHaveLength(2);
    expect(charts[0].ChartDatasetConfigs).toHaveLength(1);
    expect(refreshedConnection.project_ids).toEqual([seeded.project.id]);
  });

  it("creates a new dashboard destination", async () => {
    const seeded = await seedStripeTemplateSetup(models);

    const response = await request(app)
      .post(`/team/${seeded.team.id}/chart-templates/stripe/core-revenue/create`)
      .set("Authorization", `Bearer ${seeded.token}`)
      .send({
        connection_id: seeded.connection.id,
        dashboard: { type: "new", name: "Stripe Revenue" },
        dataset_template_ids: ["customers"],
        chart_template_ids: ["new-customers"],
      })
      .expect(200);

    const project = await models.Project.findByPk(response.body.project_id);
    const teamRole = await models.TeamRole.findOne({
      where: { team_id: seeded.team.id, user_id: seeded.user.id },
    });

    expect(project.name).toBe("Stripe Revenue");
    expect(teamRole.projects).toContain(project.id);
    expect(response.body.datasets).toHaveLength(1);
    expect(response.body.charts).toHaveLength(1);
  });

  it("creates datasets without charts", async () => {
    const seeded = await seedStripeTemplateSetup(models);

    const response = await request(app)
      .post(`/team/${seeded.team.id}/chart-templates/stripe/core-revenue/create`)
      .set("Authorization", `Bearer ${seeded.token}`)
      .send({
        connection_id: seeded.connection.id,
        dashboard: { type: "existing", project_id: seeded.project.id },
        dataset_template_ids: ["customers", "subscriptions"],
        chart_template_ids: [],
      })
      .expect(200);

    const datasets = await models.Dataset.findAll({
      where: { team_id: seeded.team.id },
      include: [{ model: models.DataRequest }],
    });
    const charts = await models.Chart.findAll({
      where: { project_id: seeded.project.id },
    });

    expect(response.body.project_id).toBe(seeded.project.id);
    expect(response.body.datasets).toHaveLength(2);
    expect(response.body.charts).toHaveLength(0);
    expect(datasets).toHaveLength(2);
    expect(datasets[0].DataRequests[0].template).toBe("stripe");
    expect(charts).toHaveLength(0);
  });

  it("applies template variable defaults when creating Jira datasets", async () => {
    const seeded = await seedJiraTemplateSetup(models);

    const response = await request(app)
      .post(`/team/${seeded.team.id}/chart-templates/jira/project-overview/create`)
      .set("Authorization", `Bearer ${seeded.token}`)
      .send({
        connection_id: seeded.connection.id,
        dashboard: { type: "existing", project_id: seeded.project.id },
        dataset_template_ids: ["issues_by_status"],
        chart_template_ids: [],
        variable_defaults: {
          projects: "CHART",
        },
      })
      .expect(200);

    const dataRequest = await models.DataRequest.findOne({
      where: { dataset_id: response.body.datasets[0].id },
    });
    const projectBinding = await models.VariableBinding.findOne({
      where: {
        entity_type: "DataRequest",
        entity_id: `${dataRequest.id}`,
        name: "projects",
      },
    });

    expect(projectBinding.default_value).toBe("CHART");
    expect(projectBinding.required).toBe(true);
  });

  it("applies sprint and board defaults when creating Jira sprint datasets", async () => {
    const seeded = await seedJiraTemplateSetup(models);

    const response = await request(app)
      .post(`/team/${seeded.team.id}/chart-templates/jira/sprint-health/create`)
      .set("Authorization", `Bearer ${seeded.token}`)
      .send({
        connection_id: seeded.connection.id,
        dashboard: { type: "existing", project_id: seeded.project.id },
        dataset_template_ids: ["sprint_summary"],
        chart_template_ids: [],
        variable_defaults: {
          sprint_id: "123",
          board_id: "77",
        },
      })
      .expect(200);

    const dataRequest = await models.DataRequest.findOne({
      where: { dataset_id: response.body.datasets[0].id },
    });
    const bindings = await models.VariableBinding.findAll({
      where: {
        entity_type: "DataRequest",
        entity_id: `${dataRequest.id}`,
      },
    });
    const bindingsByName = new Map(bindings.map((binding) => [binding.name, binding]));

    expect(dataRequest.configuration).toEqual(expect.objectContaining({
      sprintId: "{{sprint_id}}",
      boardId: "{{board_id}}",
    }));
    expect(bindingsByName.get("sprint_id")).toEqual(expect.objectContaining({
      default_value: "123",
      required: true,
    }));
    expect(bindingsByName.get("board_id")).toEqual(expect.objectContaining({
      default_value: "77",
      required: true,
    }));
  });

  it("creates Jira template charts with complete dataset config fields", async () => {
    const seeded = await seedJiraTemplateSetup(models);

    const response = await request(app)
      .post(`/team/${seeded.team.id}/chart-templates/jira/project-overview/create`)
      .set("Authorization", `Bearer ${seeded.token}`)
      .send({
        connection_id: seeded.connection.id,
        dashboard: { type: "existing", project_id: seeded.project.id },
        dataset_template_ids: ["issues_by_status"],
        chart_template_ids: ["issues-by-status"],
        variable_defaults: {
          projects: "CHART",
        },
      })
      .expect(200);

    const chart = await models.Chart.findByPk(response.body.charts[0].id, {
      include: [{ model: models.ChartDatasetConfig }],
    });
    const dataset = await models.Dataset.findByPk(response.body.datasets[0].id);
    const [cdc] = chart.ChartDatasetConfigs;

    expect(cdc.xAxis).toBe("root[].status");
    expect(cdc.yAxis).toBe("root[].issueCount");
    expect(cdc.yAxisOperation).toBe("none");
    expect(dataset.fieldsSchema).toEqual(expect.objectContaining({
      "root[].status": "string",
      "root[].issueCount": "number",
    }));
  });

  it.each(["teamEditor", "teamViewer"])("blocks %s from templates that create datasets", async (role) => {
    const seeded = await seedStripeTemplateSetup(models);
    await models.TeamRole.update({ role }, { where: { team_id: seeded.team.id, user_id: seeded.user.id } });
    const response = await request(app)
      .post(`/team/${seeded.team.id}/chart-templates/stripe/core-revenue/create`)
      .set("Authorization", `Bearer ${seeded.token}`)
      .send({ connection_id: seeded.connection.id })
      .expect(403);
    expect(response.body.error).toBe("Not authorized");
  });

  it("rejects cross-team connections", async () => {
    const seeded = await seedStripeTemplateSetup(models);
    const otherTeam = await models.Team.create(teamFactory.build());
    const otherConnection = await models.Connection.create(connectionFactory.build({
      team_id: otherTeam.id,
      type: "api",
      subType: "stripe",
      host: "https://api.stripe.com/v1",
      authentication: {},
      options: [],
    }));

    await request(app)
      .post(`/team/${seeded.team.id}/chart-templates/stripe/core-revenue/create`)
      .set("Authorization", `Bearer ${seeded.token}`)
      .send({
        connection_id: otherConnection.id,
        dashboard: { type: "existing", project_id: seeded.project.id },
        dataset_template_ids: ["customers"],
        chart_template_ids: ["new-customers"],
      })
      .expect(404);
  });

  it("rolls back rows when chart dependencies are invalid", async () => {
    const seeded = await seedStripeTemplateSetup(models);

    await request(app)
      .post(`/team/${seeded.team.id}/chart-templates/stripe/core-revenue/create`)
      .set("Authorization", `Bearer ${seeded.token}`)
      .send({
        connection_id: seeded.connection.id,
        dashboard: { type: "existing", project_id: seeded.project.id },
        dataset_template_ids: ["customers"],
        chart_template_ids: ["payment-volume"],
      })
      .expect(400);

    const datasets = await models.Dataset.count({ where: { team_id: seeded.team.id } });
    const charts = await models.Chart.count({ where: { project_id: seeded.project.id } });

    expect(datasets).toBe(0);
    expect(charts).toBe(0);
  });
});
