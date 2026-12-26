import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

import { createTestApp } from "../helpers/testApp.js";
import { getModels } from "../helpers/dbHelpers.js";
import { testDbManager } from "../helpers/testDbManager.js";
import { generateTestToken } from "../helpers/authHelpers.js";
import { userFactory } from "../factories/userFactory.js";

const { getSourceById } = require("../../sources");
const ChartController = require("../../controllers/ChartController");
const TeamController = require("../../controllers/TeamController");

describe("advisory tenant isolation", () => {
  let db;
  let app;
  let user;
  let token;
  let own;
  let foreign;

  beforeAll(async () => {
    if (!testDbManager.getSequelize()) await testDbManager.start();
    db = await getModels();
  });

  beforeEach(async () => {
    app = await createTestApp();
    for (const route of ["DatasetRoute", "DataRequestRoute", "ChartRoute", "TeamRoute", "GoogleRoute", "ProjectRoute"]) {
      require(`../../api/${route}`)(app);
    }
    user = await db.User.create(userFactory.build());
    token = generateTestToken({ id: user.id, email: user.email });
    const tenants = [];
    for (const name of ["Own", "Foreign"]) {
      const team = await db.Team.create({ name });
      const project = await db.Project.create({ team_id: team.id, name, brewName: name.toLowerCase() });
      const dataset = await db.Dataset.create({ team_id: team.id, project_ids: [project.id], name, draft: false });
      const connection = await db.Connection.create({ team_id: team.id, name, type: "api", host: "https://example.com" });
      const dataRequest = await db.DataRequest.create({ dataset_id: dataset.id, connection_id: connection.id, route: "/test", method: "GET" });
      const binding = await db.VariableBinding.create({ entity_type: "DataRequest", entity_id: `${dataRequest.id}`, name: "secret", type: "string", default_value: name });
      tenants.push({ team, project, dataset, connection, dataRequest, binding });
    }
    [own, foreign] = tenants;
    await db.TeamRole.create({ team_id: own.team.id, user_id: user.id, role: "teamOwner" });
    vi.spyOn(ChartController.prototype, "updateChartData").mockResolvedValue({});
  });

  afterEach(() => vi.restoreAllMocks());

  async function limitToProject(role) {
    await db.TeamRole.update({ role, projects: [own.project.id] }, { where: { user_id: user.id } });
  }

  it.each(["foreign", "restricted", "missing", "invalid"])("rejects %s connections before saving any part of a dataset", async (kind) => {
    await own.connection.update({ project_ids: [own.project.id] });
    let connectionId = foreign.connection.id;
    if (kind === "restricted") {
      await limitToProject("projectAdmin");
      const restricted = await db.Connection.create({ team_id: own.team.id, type: "api", project_ids: [] });
      connectionId = restricted.id;
    }
    if (kind === "missing") connectionId = 999999;
    if (kind === "invalid") connectionId = [own.connection.id];
    const result = await request(app).post(`/team/${own.team.id}/datasets/quick-create`)
      .set("Authorization", `Bearer ${token}`)
      .send({
        name: "Denied",
        dataRequests: [{ connection_id: own.connection.id }, { connection_id: connectionId }],
      });
    expect(result.status).toBe(403);
    expect(await db.Dataset.count()).toBe(2);
    expect(await db.DataRequest.count()).toBe(2);
  });

  it("allows repeated connections in an assigned project", async () => {
    await limitToProject("projectAdmin");
    await own.connection.update({ project_ids: [own.project.id] });
    const result = await request(app).post(`/team/${own.team.id}/datasets/quick-create`)
      .set("Authorization", `Bearer ${token}`)
      .send({
        name: "Allowed",
        dataRequests: [{ connection_id: own.connection.id }, { connection_id: String(own.connection.id) }],
      });
    expect(result.status).toBe(200);
    expect(result.body.DataRequests).toHaveLength(2);
    expect(result.body.project_ids).toEqual([own.project.id]);
  });

  it("refuses direct queries on saved datasets with unassigned connections", async () => {
    await limitToProject("projectAdmin");
    const run = vi.spyOn(require("../../controllers/DatasetController").prototype, "runRequest");
    const path = `/team/${own.team.id}/datasets/${own.dataset.id}/request`;
    await request(app).get(path).set("Authorization", `Bearer ${token}`).expect(403);
    await request(app).post(path).set("Authorization", `Bearer ${token}`).send({}).expect(403);
    expect(run).not.toHaveBeenCalled();
  });

  it("checks saved connection access before reading builder metadata", async () => {
    const metadata = vi.spyOn(getSourceById("api").backend, "getBuilderMetadata").mockResolvedValue({ type: "api" });
    const path = `/team/${own.team.id}/datasets/${own.dataset.id}/dataRequests/${own.dataRequest.id}/builder-metadata`;
    const read = () => request(app).get(path).set("Authorization", `Bearer ${token}`);
    await own.dataRequest.update({ connection_id: foreign.connection.id });
    expect((await read()).status).toBe(403);
    await own.dataRequest.update({ connection_id: own.connection.id });
    await limitToProject("projectAdmin");
    expect((await read()).status).toBe(403);
    expect(metadata).not.toHaveBeenCalled();
    await own.connection.update({ project_ids: [own.project.id] });
    expect((await read()).status).toBe(200);
    expect(metadata).toHaveBeenCalledWith(expect.objectContaining({
      options: expect.objectContaining({ includeSensitive: false }),
    }));
  });

  it.each(["test", "preview"])("requires query permission and an assigned connection for chart %s", async (route) => {
    const run = vi.spyOn(getSourceById("postgres").backend, "runChartQuery").mockResolvedValue([]);
    await own.connection.update({ type: "postgres", project_ids: [own.project.id] });
    const chart = { connection_id: own.connection.id, query: "SELECT 1", id: 1 };
    const send = () => request(app).post(`/project/${own.project.id}/chart/${route}`)
      .set("Authorization", `Bearer ${token}`).send(route === "preview" ? { chart } : chart);
    for (const role of ["projectEditor", "teamEditor"]) {
      await limitToProject(role);
      expect((await send()).status).toBe(403);
    }
    await limitToProject("projectAdmin");
    await own.connection.update({ project_ids: [] });
    expect((await send()).status).toBe(403);
    expect(run).not.toHaveBeenCalled();
  });

  it("allows a project administrator to test an assigned connection", async () => {
    await limitToProject("projectAdmin");
    await own.connection.update({ type: "postgres", project_ids: [own.project.id] });
    const run = vi.spyOn(getSourceById("postgres").backend, "runChartQuery").mockResolvedValue([]);
    await request(app).post(`/project/${own.project.id}/chart/test`)
      .set("Authorization", `Bearer ${token}`)
      .send({ connection_id: own.connection.id, query: "SELECT 1" }).expect(200);
    expect(run).toHaveBeenCalledOnce();
  });

  it.each(["projectViewer", "projectEditor", "projectAdmin"])("keeps temporary charts out of the dashboards for %s", async (role) => {
    await limitToProject(role);
    const project = await db.Project.create({ team_id: own.team.id, name: "Temporary", brewName: "temporary", ghost: true });
    const chart = await db.Chart.create({ project_id: project.id, name: "Private", type: "line", draft: false });
    const path = `/project/${project.id}/chart`;
    const auth = `Bearer ${token}`;
    const projects = await request(app).get(`/project/team/${own.team.id}`).set("Authorization", auth);
    expect(projects.body.map((item) => item.id)).toEqual([own.project.id]);
    expect((await request(app).get(path).set("Authorization", auth)).status).toBe(403);
    expect((await request(app).get(`${path}/${chart.id}`).set("Authorization", auth)).status).toBe(403);
    expect((await request(app).post(`${path}/${chart.id}/filter`).set("Authorization", auth).send({})).status).toBe(401);
  });

  it("binds new and updated alerts to the authorized chart, configuration and team", async () => {
    for (const tenant of [own, foreign]) {
      tenant.chart = await db.Chart.create({ project_id: tenant.project.id, name: "Chart", type: "line" });
      tenant.config = await db.ChartDatasetConfig.create({ chart_id: tenant.chart.id, dataset_id: tenant.dataset.id });
      tenant.integration = await db.Integration.create({ team_id: tenant.team.id, name: "Alerts", type: "webhook" });
    }

    const path = `/project/${own.project.id}/chart/${own.chart.id}/alert`;
    const payload = {
      type: "threshold_above",
      chart_id: own.chart.id,
      cdc_id: own.config.id,
      recipients: [user.email],
      alertIntegrations: [{ integration_id: own.integration.id, enabled: true }],
    };
    const auth = `Bearer ${token}`;
    const invalid = [
      { chart_id: foreign.chart.id, cdc_id: foreign.config.id },
      { cdc_id: foreign.config.id },
      { alertIntegrations: [{ integration_id: foreign.integration.id, enabled: true }] },
      { recipients: ["outside@example.org"] },
    ];
    for (const change of invalid) {
      await request(app).post(path).set("Authorization", auth).send({ ...payload, ...change }).expect(403);
    }
    expect(await db.Alert.count()).toBe(0);
    const created = await request(app).post(path).set("Authorization", auth).send(payload).expect(200);
    const updatePath = `${path}/${created.body.id}`;
    for (const change of invalid) {
      await request(app).put(updatePath).set("Authorization", auth).send({ ...payload, ...change }).expect(403);
    }
    const updated = await request(app).put(updatePath).set("Authorization", auth)
      .send({ ...payload, active: true }).expect(200);
    expect(updated.body.chart_id).toBe(own.chart.id);
    expect(updated.body.AlertIntegrations).toHaveLength(1);
    expect(updated.body.AlertIntegrations[0].integration_id).toBe(own.integration.id);
  });

  it("checks saved alert destinations against the current team before delivery", async () => {
    const { getAlertDestinations } = require("../../modules/alerts/destinations");
    const integration = await db.Integration.create({ team_id: own.team.id, name: "Alerts", type: "webhook" });
    const resolve = () => getAlertDestinations(own.team.id, [user.email], [{ integration_id: integration.id }]);
    expect((await resolve()).integrations[0].id).toBe(integration.id);
    await integration.update({ team_id: foreign.team.id });
    expect(await resolve()).toBeNull();
    await integration.update({ team_id: own.team.id });
    await db.TeamRole.destroy({ where: { user_id: user.id } });
    expect(await resolve()).toBeNull();
  });

  it("takes dataset ownership from the authorized path", async () => {
    const result = await request(app).post(`/team/${own.team.id}/datasets`)
      .set("Authorization", `Bearer ${token}`)
      .send({ team_id: foreign.team.id, name: "Injected", project_ids: [] });
    expect(result.status).toBe(200);
    expect(result.body.team_id).toBe(own.team.id);
    expect(await db.Dataset.count({ where: { team_id: foreign.team.id, name: "Injected" } })).toBe(0);
  });

  it.each(["foreign", "restricted", "missing"])("rejects %s quick-create datasets without writing or running a chart", async (kind) => {
    let datasetId = foreign.dataset.id;
    if (kind === "restricted") {
      await db.TeamRole.update({ role: "projectAdmin", projects: [own.project.id] }, { where: { user_id: user.id } });
      await own.dataset.update({ project_ids: [] });
      datasetId = own.dataset.id;
    }
    if (kind === "missing") datasetId = 999999;
    const result = await request(app).post(`/project/${own.project.id}/chart/quick-create`)
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "Test", type: "table", chartDatasetConfigs: [{ dataset_id: datasetId, xAxis: "root[]" }] });
    expect(result.status).toBe(403);
    expect(await db.Chart.count()).toBe(0);
    expect(await db.ChartDatasetConfig.count()).toBe(0);
    expect(ChartController.prototype.updateChartData).not.toHaveBeenCalled();
  });

  it("keeps allowed quick-create datasets available", async () => {
    const result = await request(app).post(`/project/${own.project.id}/chart/quick-create`)
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "Test", type: "table", chartDatasetConfigs: [{ dataset_id: own.dataset.id, xAxis: "root[]" }] });
    expect(result.status).toBe(200);
    expect(await db.ChartDatasetConfig.count({ where: { dataset_id: own.dataset.id } })).toBe(1);
  });

  it("does not update foreign data request bindings", async () => {
    await request(app).put(`/team/${own.team.id}/datasets/${own.dataset.id}/dataRequests/${own.dataRequest.id}/variableBindings/${foreign.binding.id}`)
      .set("Authorization", `Bearer ${token}`).send({ default_value: "Changed" });
    expect((await foreign.binding.reload()).default_value).toBe("Foreign");
  });

  it.each(["DataRequest", "Dataset"])("keeps %s binding ownership fixed while allowing value edits", async (entityType) => {
    const entityId = entityType === "Dataset" ? own.dataset.id : own.dataRequest.id;
    await own.binding.update({ entity_type: entityType, entity_id: `${entityId}` });
    const suffix = entityType === "DataRequest" ? `/dataRequests/${own.dataRequest.id}` : "";
    const path = `/team/${own.team.id}/datasets/${own.dataset.id}${suffix}`;
    const result = await request(app).put(`${path}/variableBindings/${own.binding.id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ entity_id: `${foreign.dataRequest.id}`, entity_type: "DataRequest", default_value: "Changed" });
    expect(result.status).toBe(200);
    await own.binding.reload();
    expect(own.binding.entity_id).toBe(`${entityId}`);
    expect(own.binding.entity_type).toBe(entityType);
    expect(own.binding.default_value).toBe("Changed");
  });

  it("rejects scoped Data API keys on the main API", async () => {
    const key = await new TeamController().createApiKey(own.team.id, user, {
      name: "Read only", scopes: ["data:read"], allProjects: false, projectIds: [own.project.id],
    });
    const result = await request(app).get("/team").set("Authorization", `Bearer ${key.token}`);
    expect(result.status).toBe(401);
  });

  it("blocks foreign data requests and Google connections for team owners", async () => {
    for (const path of [
      `/team/${own.team.id}/datasets/${foreign.dataset.id}/dataRequests`,
      `/team/${own.team.id}/connections/${foreign.connection.id}/google/ga/metadata`,
    ]) {
      const result = await request(app).get(path).set("Authorization", `Bearer ${token}`);
      expect(result.status).toBe(403);
    }
  });
});
