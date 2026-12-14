import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { createRequire } from "node:module";
import { getModels } from "../helpers/dbHelpers.js";
import { testDbManager } from "../helpers/testDbManager.js";
import { teamFactory } from "../factories/teamFactory.js";
import { userFactory } from "../factories/userFactory.js";
import { projectFactory } from "../factories/projectFactory.js";

const require = createRequire(import.meta.url);
const auth = require("../../apps/shopify/auth");
const shopifyHttp = require("@shopify/shopify-api/runtime");
const originalFetch = shopifyHttp.abstractFetch;
const teamSettings = require("../../apps/shopify/teamSettings");
const sharedReports = require("../../apps/shopify/sharedReports");
const reportView = require("../../apps/shopify/reportView");
const webhooks = require("../../apps/shopify/webhooks");
const { visibleRows } = require("../../sources/plugins/shopify/shopify.erasure");
const { encrypt } = require("../../modules/cbCrypto");
const appId = "00000000000000000000000000000001";
const domain = "report-test.myshopify.com";
const shopId = "gid://shopify/Shop/42";
const owner = { appId, shopId, domain, subject: "12", owner: true };

describe("Hosted Shopify installation", () => {
  let models;
  let admin;
  let team;
  let project;
  let install;
  beforeAll(async () => {
    await testDbManager.start();
    models = await getModels();
  });
  beforeEach(async () => {
    vi.stubEnv("CB_SHOPIFY_CLIENT_ID", appId);
    vi.stubEnv("CB_SHOPIFY_CLIENT_SECRET", "test-app-secret");
    vi.stubEnv("CB_API_HOST", "https://example.test");
    admin = await models.User.create(userFactory.build());
    team = await models.Team.create(teamFactory.build());
    project = await models.Project.create(projectFactory.build({ team_id: team.id }));
    await models.TeamRole.create({ team_id: team.id, user_id: admin.id, role: "teamAdmin" });
    await models.ShopifyInstallation.destroy({ where: { appId, shopId } });
    install = await models.ShopifyInstallation.create({ appId, shopId, domain, generation: randomUUID(),
      installedAt: new Date(), status: "pending" });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    shopifyHttp.setAbstractFetchFunc(originalFetch);
  });

  async function challenge(expires = 60000) {
    const code = randomBytes(32).toString("hex");
    await models.ShopifyLink.create({ appId, shopId, digest: createHash("sha256").update(code).digest("hex"),
      generation: install.generation, subject: owner.subject, expiresAt: new Date(Date.now() + expires) });
    return code;
  }

  function delivery(topic, body) {
    const raw = Buffer.from(JSON.stringify(body));
    const deliveryId = randomUUID();
    const signature = createHmac("sha256", process.env.CB_SHOPIFY_CLIENT_SECRET).update(raw).digest("base64");
    return { key: { appId, topic, deliveryId }, raw, headers: {
      "x-shopify-topic": topic, "x-shopify-webhook-id": deliveryId, "x-shopify-shop-domain": domain,
      "x-shopify-hmac-sha256": signature, "x-shopify-triggered-at": new Date().toISOString(),
    } };
  }

  const proposal = (code) => ({ code, teamId: team.id, projectId: project.id, userId: admin.id });

  it("hides managed stores and rejects installation when hosted credentials are incomplete", async () => {
    const code = await challenge();
    await auth.proposeLink(proposal(code));
    const { id } = await auth.completeLink(code, owner);
    vi.stubEnv("CB_SHOPIFY_CLIENT_SECRET", "");

    expect(await teamSettings.listStores(team.id, admin.id)).toEqual({ configured: false, stores: [] });
    await expect(teamSettings.storeSettings(team.id, admin.id, id)).rejects.toMatchObject({ status: 404 });
    await expect(auth.startIntent({ ...proposal(code), host: domain })).rejects.toMatchObject({ status: 503 });
    expect((await install.reload()).status).toBe("active");
  });

  it("enforces a regular store plan for reports while keeping owner settings and privacy available", async () => {
    const express = require("express");
    const request = require("supertest");
    const billing = require("../../apps/shopify/billing");
    const subscription = vi.fn().mockResolvedValue(null);
    billing.configureShopifyBilling(subscription);
    const session = vi.spyOn(auth, "staffSession").mockResolvedValue({ ...owner, development: false });
    const app = express();
    app.use(express.json());
    require("../../apps/shopify/routes")(app);
    const post = (path, body = {}) => request(app).post(`/apps/shopify/${path}`).set("Authorization", "Bearer fixture").send(body);
    try {
      expect((await post("reports").expect(200)).body).toMatchObject({ owner: true, reports: [], billingMessage: expect.any(String) });
      await post("reports/view", { projectId: project.id }).expect(402);
      await post("instance-settings").expect(200);
      await post("privacy").expect(200);
      subscription.mockResolvedValue({ currentBillingCycle: { endTime: new Date(Date.now() + 60000).toISOString() } });
      expect((await post("reports").expect(200)).body).not.toHaveProperty("billingMessage");
      expect(subscription).toHaveBeenCalledWith({ appId, shopId });
    } finally {
      session.mockRestore();
      billing.configureShopifyBilling(billing.partnerSubscription);
    }
  });

  it("lets the owner delegate report management to a verified staff identity and revoke it", async () => {
    const managers = require("../../apps/shopify/reportManagers");
    const staff = { ...owner, owner: false, subject: "44", email: "manager@example.test" };
    expect(await managers.permission(staff)).toBe("viewer");
    await managers.manage(staff, { action: "request", subject: "unrelated" });
    expect(await managers.permission(staff)).toBe("requested");
    await expect(managers.manage(staff, { action: "approve", subject: staff.subject })).rejects.toMatchObject({ status: 403 });
    expect(await managers.manage(owner)).toEqual([{ subject: staff.subject, email: staff.email, status: "requested" }]);
    await managers.manage(owner, { action: "approve", subject: staff.subject });
    expect(await managers.permission(staff)).toBe("manager");
    expect(await managers.permission({ ...staff, shopId: "another-shop" })).toBe("viewer");
    await managers.manage(owner, { action: "remove", subject: staff.subject });
    expect(await managers.permission(staff)).toBe("viewer");
  });

  it("lets a self-hosted-only owner complete a customer data request", async () => {
    const privacy = require("../../apps/shopify/privacy");
    await install.update({ reportInstance: { url: "https://reports.example.test", reports: [] } });
    const event = delivery("customers/data_request", { shop_id: 42, shop_domain: domain, orders_requested: [500] });
    const { deliveryId } = event.key;
    await webhooks.receive(event.headers, event.raw);
    expect(await privacy.requests(owner)).toMatchObject([{ deliveryId }]);
    await expect(privacy.disclosure({ ...owner, owner: false }, deliveryId)).rejects.toMatchObject({ status: 403 });
    expect(await privacy.disclosure(owner, deliveryId)).toMatchObject({ orders: [], refunds: [] });
    await privacy.disclosure(owner, deliveryId, true);
    expect(await privacy.requests(owner)).toEqual([]);
  });

  it("schedules deletions ahead of an import backlog and waits before retrying failed imports", async () => {
    const { schedule, run } = require("../../apps/shopify/queue");
    const root = { appId, domain, generation: install.generation, status: "pending", triggeredAt: new Date() };
    await models.ShopifyReceipt.bulkCreate(Array.from({ length: 250 }, () => ({
      ...root, deliveryId: randomUUID(), topic: "orders/create",
    })));
    const deletion = { ...root, deliveryId: randomUUID(), topic: "customers/redact" };
    await models.ShopifyReceipt.create(deletion);
    const queue = { addBulk: vi.fn() };
    await schedule(queue);
    const jobs = queue.addBulk.mock.calls[0][0];
    expect(jobs.find((job) => job.data.deliveryId === deletion.deliveryId).opts.priority).toBe(1);
    const job = jobs.find((item) => item.data.topic === "orders/create");
    const spy = vi.spyOn(models.ShopifyInstallation, "findOne").mockRejectedValueOnce(new Error("Busy"));
    try {
      await expect(run(job, queue)).rejects.toThrow("Busy");
    } finally {
      spy.mockRestore();
    }
    queue.addBulk.mockClear();
    await schedule(queue);
    expect(queue.addBulk.mock.calls[0][0].some((item) => item.data.deliveryId === job.data.deliveryId)).toBe(false);
  });

  it("requires the same Shopify owner and current Chartbrew team access, then consumes the link", async () => {
    const code = await challenge();
    await expect(auth.completeLink(code, owner)).rejects.toMatchObject({ status: 409 });
    await expect(auth.proposeLink({ ...proposal(code), userId: admin.id + 99999 })).rejects.toMatchObject({ status: 403 });
    await auth.proposeLink(proposal(code));
    await expect(auth.completeLink(code, { ...owner, subject: "13" })).rejects.toMatchObject({ status: 403 });
    expect(await auth.reviewDestination(code, owner)).toEqual({ team: team.name, dashboard: project.name });
    const first = await auth.completeLink(code, owner);
    await expect(auth.completeLink(code, owner)).rejects.toMatchObject({ status: 410 });
    const again = await challenge();
    await auth.proposeLink(proposal(again));
    expect(await auth.completeLink(again, owner)).toEqual(first);
    const connection = await models.Connection.findByPk(first.id);
    expect(connection.project_ids).toEqual([project.id]);
    expect(connection.authentication.type).toBe("shopify_installation");
    expect(connection.password).toBeFalsy();
  });

  it("recovers the dashboard after Shopify reopens and shares it only when the owner confirms", async () => {
    const code = await challenge();
    const result = await auth.proposeLink(proposal(code));
    expect(result.returnUrl).toBe(`https://admin.shopify.com/store/report-test/apps/${appId}`);
    await challenge(); // The owner opened Connect again before returning to Shopify.
    const selected = await auth.resumeConnection(owner);
    expect(selected).toMatchObject({ team: team.name, dashboard: project.name });
    expect(await auth.resumeConnection({ ...owner, subject: "22" })).toBeNull();
    expect(await auth.resumeConnection({ ...owner, owner: false })).toBeNull();
    expect(await auth.resumeConnection({ ...owner, shopId: "another-store" })).toBeNull();
    expect(await sharedReports.list(owner)).toMatchObject({ connected: false, reports: [] });
    const confirm = { requestId: selected.requestId, shareReport: true };
    await expect(auth.completeLink(null, { ...owner, subject: "22" }, confirm)).rejects.toMatchObject({ status: 410 });
    await auth.completeLink(null, owner, confirm);
    expect(await sharedReports.list(owner)).toMatchObject({ connected: true, reports: [{ id: project.id }] });
    await expect(auth.completeLink(null, owner, confirm)).rejects.toMatchObject({ status: 410 });
  });

  it("does not recover an expired selection or a selection from an earlier installation", async () => {
    const code = await challenge();
    await auth.proposeLink(proposal(code));
    const { requestId } = await auth.resumeConnection(owner);
    const link = await models.ShopifyLink.findByPk(requestId);
    await link.update({ expiresAt: new Date(Date.now() - 1000) });
    expect(await auth.resumeConnection(owner)).toBeNull();
    await expect(auth.completeLink(null, owner, { requestId })).rejects.toMatchObject({ status: 410 });
    await link.update({ expiresAt: new Date(Date.now() + 60000), generation: randomUUID() });
    expect(await auth.resumeConnection(owner)).toBeNull();
    expect((await install.reload()).status).toBe("pending");
  });

  it("creates a private dashboard only after approval and scopes Chartbrew shortcuts to report managers", async () => {
    await models.TeamRole.update({ role: "teamOwner" }, { where: { team_id: team.id, user_id: admin.id } });
    const code = await challenge();
    const request = { ...proposal(code), starter: true, projectId: null };
    await expect(auth.proposeLink({ ...request, userId: admin.id + 99999 })).rejects.toMatchObject({ status: 403 });
    await expect(auth.proposeLink({ ...request, starter: false })).rejects.toMatchObject({ status: 403 });
    await auth.proposeLink(request);
    const selection = await auth.resumeConnection(owner);
    expect(selection).toMatchObject({ team: team.name, dashboard: "Shopify store report", starter: true });
    expect(await models.Project.count({ where: { team_id: team.id } })).toBe(1);
    const confirmation = { requestId: selection.requestId, shareReport: true };
    const connection = await auth.completeLink(null, owner, confirmation);
    await expect(auth.completeLink(null, owner, confirmation)).rejects.toMatchObject({ status: 410 });
    const [id] = (await install.reload()).reportIds;
    expect(id).not.toBe(project.id);
    expect(await models.Project.findByPk(id)).toMatchObject({ name: selection.dashboard, team_id: team.id, public: false });
    expect(await models.Chart.count({ where: { project_id: id } })).toBeGreaterThan(0);
    expect(await models.Chart.count({ where: { project_id: project.id } })).toBe(0);

    const manager = await sharedReports.list({ ...owner, canManageReports: true });
    expect(manager.createUrl).toContain(`/connections/${connection.id}/templates?team=${team.id}`);
    expect(manager.settingsUrl).toContain(`/integrations/shopify/${connection.id}?team=${team.id}`);
    expect(manager.reports[0].editUrl).toContain(`/dashboard/${id}?team=${team.id}`);
    const viewer = await sharedReports.list({ ...owner, owner: false, canManageReports: false });
    expect(viewer).not.toHaveProperty("createUrl");
    expect(viewer).not.toHaveProperty("settingsUrl");
    expect(viewer.reports[0]).not.toHaveProperty("editUrl");
  });

  it("creates the selected starter charts only on confirmation and waits for the first import", async () => {
    const code = await challenge();
    await auth.proposeLink({ ...proposal(code), starter: true });
    const selected = await auth.resumeConnection(owner);
    expect(selected).toMatchObject({ starter: true, dashboard: project.name });
    expect(await auth.reviewDestination(code, owner)).toMatchObject({ starter: true });
    expect(await models.Chart.count({ where: { project_id: project.id } })).toBe(0);
    await expect(auth.proposeLink(proposal(code))).rejects.toMatchObject({ status: 409 });
    const connection = await auth.completeLink(null, owner, { requestId: selected.requestId, shareReport: true });
    const charts = await models.Chart.findAll({ where: { project_id: project.id } });
    expect(charts.map(({ name }) => name)).toEqual(expect.arrayContaining(["Total sales", "Orders placed", "Sales over time"]));
    expect(charts.every((chart) => chart.onReport && !chart.draft && !chart.public)).toBe(true);
    expect((await project.reload()).public).toBe(false);
    expect(await sharedReports.list(owner)).toMatchObject({ reports: [{ id: project.id, preparing: true }] });
    await models.ShopifySync.update({ publishedRevision: randomUUID() }, { where: { connectionId: connection.id } });
    expect((await sharedReports.list(owner)).reports[0]).not.toHaveProperty("preparing");
    await expect(auth.completeLink(code, owner)).rejects.toMatchObject({ status: 410 });
    await expect(auth.proposeLink({ ...proposal(await challenge()), starter: true })).rejects.toMatchObject({ status: 409 });
  });

  it("rolls back the connection if the destination becomes public before confirmation", async () => {
    const code = await challenge();
    await auth.proposeLink({ ...proposal(code), starter: true });
    await project.update({ public: true });
    await expect(auth.completeLink(code, owner, { shareReport: true })).rejects.toMatchObject({ status: 409 });
    expect((await install.reload()).status).toBe("pending");
    expect(await models.Connection.count({ where: { team_id: team.id } })).toBe(0);
    await project.update({ public: false });
    await auth.completeLink(code, owner, { shareReport: false });
    expect(await models.Chart.count({ where: { project_id: project.id } })).toBeGreaterThan(0);
    expect((await sharedReports.list(owner)).reports).toEqual([]);
  });

  it("shares only selected reports, switches as Shopify staff and revokes removed reports", async () => {
    const manager = { ...owner, owner: false, subject: "22", canManageReports: true };
    const staff = { ...owner, owner: false, subject: "33", canManageReports: false };
    const code = await challenge();
    await auth.proposeLink(proposal(code));
    await auth.completeLink(code, owner);
    expect((await sharedReports.list(staff)).reports).toEqual([]);
    const other = await models.Project.create(projectFactory.build({ team_id: team.id }));
    await other.update({ brewName: null });
    const visible = await models.Chart.create({ project_id: project.id, name: "Visible", type: "markdown", onReport: true, draft: false });
    await models.Chart.create({ project_id: project.id, name: "Hidden", type: "markdown", onReport: false, draft: false });
    await models.Chart.create({ project_id: project.id, name: "Draft", type: "markdown", onReport: true, draft: true });

    async function share(projectId) {
      await teamSettings.storeSettings(team.id, admin.id, (await install.reload()).connectionId, { projectId, allowed: true });
      const { code: shareCode } = await sharedReports.beginShare(manager);
      await expect(auth.proposeLink(proposal(shareCode))).rejects.toMatchObject({ status: 410 });
      await auth.proposeLink({ ...proposal(shareCode), projectId, purpose: "report" });
      await expect(sharedReports.change({ ...manager, subject: "99" }, "share", { code: shareCode })).rejects.toMatchObject({ status: 403 });
      await sharedReports.change(manager, "share", { code: shareCode });
    }
    await share(project.id);
    await expect(reportView(staff, { projectId: other.id })).rejects.toMatchObject({ status: 404 });
    await share(other.id);
    const third = await models.Project.create(projectFactory.build({ team_id: team.id }));
    await share(third.id);
    await project.update({ dashboardTitle: "Zulu" });
    await other.update({ dashboardTitle: "Bravo" });
    await third.update({ dashboardTitle: "Alpha" });
    const tabs = async () => (await sharedReports.list(staff)).reports.map((item) => item.id);
    expect(await tabs()).toEqual([project.id, third.id, other.id]);
    await expect(sharedReports.change(manager, "move_after", { projectId: third.id })).rejects.toMatchObject({ status: 404 });
    await sharedReports.change(manager, "main", { projectId: other.id });
    expect(await tabs()).toEqual([other.id, third.id, project.id]);
    await sharedReports.change(manager, "remove", { projectId: other.id });
    expect(await tabs()).toEqual([third.id, project.id]);
    await sharedReports.change(manager, "show", { projectId: other.id });
    await sharedReports.change(manager, "remove", { projectId: third.id });
    await sharedReports.change(manager, "main", { projectId: other.id });
    expect((await sharedReports.list(staff)).reports.map((item) => item.id)).toEqual([other.id, project.id]);
    expect((await reportView(staff, { projectId: other.id })).id).toBe(other.id);
    const view = await reportView(staff, { projectId: project.id });
    expect(view.Charts.map((chart) => chart.id)).toEqual([visible.id]);
    expect(view).not.toHaveProperty("password");
    expect(view.Charts[0]).not.toHaveProperty("snapshotToken");
    expect((await sharedReports.list(staff)).reports[0].id).toBe(other.id);
    await expect(sharedReports.beginShare(staff)).rejects.toMatchObject({ status: 403 });
    await expect(sharedReports.change(staff, "main", { projectId: project.id })).rejects.toMatchObject({ status: 403 });
    await expect(reportView({ ...staff, shopId: "another-shop" }, { projectId: project.id })).rejects.toMatchObject({ status: 409 });
    await sharedReports.change(manager, "remove", { projectId: other.id });
    expect((await sharedReports.list(staff)).reports[0].id).toBe(project.id);
    await expect(reportView(staff, { projectId: other.id })).rejects.toMatchObject({ status: 404 });
    expect(await models.Project.findByPk(other.id)).toBeTruthy();
    await webhooks.disconnect(owner);
    expect((await install.reload()).reportIds).toEqual([]);
  });

  it("keeps existing shared reports approved when a store admin hides one", async () => {
    const code = await challenge();
    await auth.proposeLink(proposal(code));
    await auth.completeLink(code, owner);
    await install.reload();
    await install.update({ allowedReportIds: null, reportIds: [project.id] });
    const manager = { ...owner, canManageReports: true };
    expect((await sharedReports.list(manager)).reports).toMatchObject([{ id: project.id }]);
    await sharedReports.change(manager, "remove", { projectId: project.id });
    expect((await sharedReports.list(manager)).available).toMatchObject([{ id: project.id }]);
    await sharedReports.change(manager, "show", { projectId: project.id });
    expect((await sharedReports.list(manager)).reports).toMatchObject([{ id: project.id }]);
  });

  it("enforces team and store permissions when a report is approved, shown and revoked", async () => {
    const code = await challenge();
    await auth.proposeLink(proposal(code));
    const { id } = await auth.completeLink(code, owner);
    const manager = { ...owner, canManageReports: true };
    const staff = { ...owner, owner: false, canManageReports: false };
    const grant = { projectId: project.id, allowed: true };
    expect(await teamSettings.listStores(team.id, admin.id)).toMatchObject({ stores: [{ connectionId: id, domain }] });
    const role = await models.TeamRole.findOne({ where: { team_id: team.id, user_id: admin.id } });
    await role.update({ role: "teamEditor" });
    await expect(teamSettings.listStores(team.id, admin.id)).rejects.toMatchObject({ status: 403 });
    await expect(teamSettings.storeSettings(team.id, admin.id, id, grant)).rejects.toMatchObject({ status: 403 });
    await expect(teamSettings.disconnectStore(team.id, admin.id, id)).rejects.toMatchObject({ status: 403 });
    await role.update({ role: "teamAdmin" });
    const other = await models.Team.create(teamFactory.build());
    await models.TeamRole.create({ team_id: other.id, user_id: admin.id, role: "teamOwner" });
    await expect(teamSettings.storeSettings(other.id, admin.id, id, grant)).rejects.toMatchObject({ status: 404 });
    const foreign = await models.Project.create(projectFactory.build({ team_id: other.id }));
    await expect(teamSettings.storeSettings(team.id, admin.id, id, { ...grant, projectId: foreign.id })).rejects.toMatchObject({ status: 400 });
    await expect(sharedReports.change(manager, "show", grant)).rejects.toMatchObject({ status: 403 });
    await teamSettings.storeSettings(team.id, admin.id, id, grant);
    expect((await sharedReports.list(manager)).available).toMatchObject([{ id: project.id }]);
    expect(await sharedReports.list(staff)).not.toHaveProperty("available");
    await expect(sharedReports.change(staff, "show", grant)).rejects.toMatchObject({ status: 403 });
    await expect(sharedReports.sharedProject(staff, project.id)).rejects.toMatchObject({ status: 404 });
    await sharedReports.change(manager, "show", grant);
    expect((await teamSettings.storeSettings(team.id, admin.id, id)).reports).toMatchObject([{ id: project.id, main: true }]);
    await teamSettings.storeSettings(team.id, admin.id, id, { ...grant, allowed: false });
    expect((await sharedReports.list(staff)).reports).toEqual([]);
    await expect(sharedReports.sharedProject(staff, project.id)).rejects.toMatchObject({ status: 404 });
    await expect(sharedReports.change(manager, "show", grant)).rejects.toMatchObject({ status: 403 });
    const { code: staleCode } = await sharedReports.beginShare(manager);
    await auth.proposeLink({ ...proposal(staleCode), purpose: "report" });
    await expect(sharedReports.change(manager, "share", { code: staleCode })).rejects.toMatchObject({ status: 403 });
    await expect(teamSettings.disconnectStore(other.id, admin.id, id)).rejects.toMatchObject({ status: 404 });
    await teamSettings.disconnectStore(team.id, admin.id, id);
    await teamSettings.disconnectStore(team.id, admin.id, id);
    expect(await install.reload()).toMatchObject({ status: "uninstalled", credentials: null, allowedReportIds: [], reportIds: [] });
    expect((await models.Connection.findByPk(id)).active).toBe(false);
    expect((await sharedReports.list(staff)).connected).toBe(false);
  });

  it("rejects expired links, changed roles, a different team, or a reinstalled shop", async () => {
    await expect(auth.proposeLink(proposal(await challenge(-100)))).rejects.toMatchObject({ status: 410 });
    const code = await challenge();
    await auth.proposeLink(proposal(code));
    const role = await models.TeamRole.findOne({ where: { team_id: team.id, user_id: admin.id } });
    await role.update({ role: "teamViewer" });
    await expect(auth.completeLink(code, owner)).rejects.toMatchObject({ status: 403 });
    await role.update({ role: "teamAdmin" });
    await admin.increment("sessionVersion");
    await expect(auth.reviewDestination(code, owner)).rejects.toMatchObject({ status: 403 });
    await admin.reload();
    await admin.update({ sessionVersion: 0 });
    await install.update({ teamId: team.id + 999 });
    await expect(auth.completeLink(code, owner)).rejects.toMatchObject({ status: 409 });
    await install.update({ generation: randomUUID() });
    await expect(auth.completeLink(code, owner)).rejects.toMatchObject({ status: 410 });
  });

  it("binds a Chartbrew install request to one account, dashboard, app and shop", async () => {
    const input = { host: domain, teamId: team.id, projectId: project.id, userId: admin.id };
    const first = await auth.startIntent(input);
    expect(new URL(first.url).hostname).toBe("admin.shopify.com");
    const code = await challenge();
    const other = await auth.startIntent({ ...input, host: "different.myshopify.com" });
    await expect(auth.proposeLink({ ...proposal(code), intent: other.code })).rejects.toMatchObject({ status: 410 });
    await auth.proposeLink({ ...proposal(code), intent: first.code });
    await expect(auth.proposeLink({ ...proposal(code), intent: first.code })).rejects.toMatchObject({ status: 410 });
    expect(await auth.completeLink(code, owner)).toHaveProperty("id");
  });

  it("serializes rotating offline credentials for competing workers", async () => {
    const code = await challenge();
    await auth.proposeLink(proposal(code));
    const linked = await auth.completeLink(code, owner);
    const connection = await models.Connection.findByPk(linked.id);
    await install.update({ credentials: encrypt(JSON.stringify({
      access: "expired-access", refresh: "old-refresh", expires: Date.now() - 100, refreshExpires: Date.now() + 120000,
    })) });
    const exchange = vi.fn(async () => new Response(JSON.stringify({
      access_token: "new-access", refresh_token: "new-refresh", expires_in: 3600,
      refresh_token_expires_in: 36000, scope: "read_orders",
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    shopifyHttp.setAbstractFetchFunc(exchange);
    expect(await Promise.all([auth.offlineToken(connection), auth.offlineToken(connection)])).toEqual(["new-access", "new-access"]);
    expect(exchange).toHaveBeenCalledTimes(1);
    await install.reload();
    expect(install.credentials).not.toContain("new-access");
    await install.update({ credentials: null, status: "uninstalled" });
    await expect(auth.offlineToken(connection)).rejects.toMatchObject({ status: 401 });
  });
  it("stops imports during rollback and continues pending privacy work", async () => {
    const code = await challenge();
    await auth.proposeLink(proposal(code));
    const linked = await auth.completeLink(code, owner);
    const revision = randomUUID();
    await models.ShopifySync.create({ connectionId: linked.id, teamId: team.id, domain, publishedRevision: revision });
    const orderId = "gid://shopify/Order/900";
    await models.ShopifyOrderFact.create({ connectionId: linked.id, revision, orderId, placedAt: new Date(), fact: { id: orderId } });
    const key = { appId, topic: "customers/redact", deliveryId: randomUUID() };
    await models.ShopifyReceipt.create({ ...key, status: "pending", generation: install.generation,
      domain, triggeredAt: new Date(), referencesJson: { orderIds: [orderId] } });
    vi.stubEnv("CB_DISABLED_SERVER_SOURCES", "shopify");
    const { run } = require("../../apps/shopify/queue");
    expect(await run({ name: "refresh", data: { id: linked.id } })).toBeUndefined();
    await run({ name: "delivery", data: key });
    expect((await models.ShopifyReceipt.findOne({ where: key })).status).toBe("done");
    expect(await models.ShopifyOrderFact.count({ where: { connectionId: linked.id } })).toBe(0);
    expect((await models.Connection.findByPk(linked.id)).active).toBe(true);
  });

  it("acknowledges signed deliveries once, removes order facts and fences an active import on uninstall", async () => {
    const code = await challenge();
    await auth.proposeLink(proposal(code));
    const { id } = await auth.completeLink(code, owner);
    const conn = await models.Connection.findByPk(id);
    const revision = randomUUID();
    const orderId = "gid://shopify/Order/500";
    await models.ShopifySync.create({ connectionId: id, teamId: team.id, domain, lease: randomUUID(), publishedRevision: revision });
    await models.ShopifyOrderFact.create({ connectionId: id, revision, orderId, placedAt: new Date(), fact: { id: orderId } });

    const receipts = [];
    for (let index = 0; index < 20; index += 1) {
      const event = delivery("orders/updated", { id: 500 });
      const start = performance.now();
      await webhooks.receive(event.headers, event.raw); // oxlint-disable-line no-await-in-loop
      receipts.push(performance.now() - start);
    }
    const p95 = receipts.sort((a, b) => a - b)[18];
    process.stdout.write(`Shopify durable receipt p95: ${Math.round(p95)} ms\n`);
    expect(p95).toBeLessThan(1000);
    const privacy = require("../../apps/shopify/privacy");
    const dataRequest = delivery("customers/data_request", { shop_id: 42, shop_domain: domain, orders_requested: [500] });
    await webhooks.receive(dataRequest.headers, dataRequest.raw);
    expect((await privacy.requests(owner)).map((r) => r.deliveryId)).toContain(dataRequest.key.deliveryId);
    await expect(privacy.disclosure({ ...owner, owner: false }, dataRequest.key.deliveryId)).rejects.toMatchObject({ status: 403 });
    expect(await privacy.disclosure(owner, dataRequest.key.deliveryId)).toMatchObject({ orders: [{ id: orderId }], refunds: [] });
    expect(await privacy.disclosure(owner, dataRequest.key.deliveryId, true)).toEqual({ completed: true });
    expect(await privacy.requests(owner)).toEqual([]);

    const erase = delivery("customers/redact", { shop_id: 42, shop_domain: domain, orders_to_redact: [500] });
    await expect(webhooks.receive(erase.headers, Buffer.from("{}"))).rejects.toMatchObject({ status: 401 });
    await webhooks.receive(erase.headers, erase.raw);
    await webhooks.receive(erase.headers, erase.raw);
    expect(await models.ShopifyReceipt.count({ where: erase.key })).toBe(1);
    const invalidate = vi.fn().mockResolvedValue();
    await webhooks.processReceipt(erase.key, { invalidate });
    expect(await models.ShopifyOrderFact.count({ where: { connectionId: id } })).toBe(0);
    expect(await visibleRows(conn, [{ id: orderId }])).toEqual([]);
    expect(invalidate).toHaveBeenCalledWith(id);
    await webhooks.processReceipt(erase.key, { invalidate });
    expect(invalidate).toHaveBeenCalledTimes(1);

    const uninstall = delivery("app/uninstalled", { id: 42, myshopify_domain: domain });
    await webhooks.receive(uninstall.headers, uninstall.raw);
    expect((await conn.reload()).active).toBe(false);
    expect((await models.ShopifySync.findByPk(id)).lease).toBeNull();
    await expect(auth.offlineToken(conn)).rejects.toMatchObject({ status: 401 });
    await webhooks.processReceipt(uninstall.key, { invalidate });
    const redact = delivery("shop/redact", { shop_id: 42, shop_domain: domain });
    await webhooks.receive(redact.headers, redact.raw);
    await webhooks.processReceipt(redact.key, { invalidate });
    expect(await models.ShopifyInstallation.count({ where: { appId, shopId } })).toBe(0);
    expect(await models.ShopifySync.findByPk(id)).toBeNull();
    expect((await conn.reload()).getDataValue("host")).toBeNull();
    expect((await models.ShopifyReceipt.findOne({ where: redact.key })).domain).toBe("");
  });
});
