require("@shopify/shopify-api/adapters/node");
const { shopifyApi, InvalidJwtError, RequestedTokenType, LogSeverity } = require("@shopify/shopify-api");
const { randomUUID, createHash, randomBytes } = require("node:crypto");
const { Op } = require("sequelize");
const db = require("../../models/models");
const { encrypt, decrypt } = require("../../modules/cbCrypto");
const request = require("../../modules/safeRequest");
const { API_VERSION, storeDomain } = require("../../sources/plugins/shopify/shopify.client");
const { adminRoles } = require("../../../shared/roles.json");
const ChartTemplateController = require("../../controllers/ChartTemplateController");
const ProjectController = require("../../controllers/ProjectController");

const storeDashboardName = "Shopify store report";

function httpError(status, message) {
  return Object.assign(new Error(message), { status, publicMessage: message });
}

function invalidSession() {
  return Object.assign(httpError(401, "Reopen Chartbrew in Shopify admin."), { code: "SHOPIFY_INVALID_SESSION" });
}

function hostedAppId() {
  const id = process.env.CB_SHOPIFY_CLIENT_ID;
  return /^[a-f0-9]{32}$/.test(id || "") && process.env.CB_SHOPIFY_CLIENT_SECRET?.trim() ? id : null;
}

function sdk() {
  const apiKey = hostedAppId();
  const apiSecretKey = process.env.CB_SHOPIFY_CLIENT_SECRET;
  if (!apiKey) throw httpError(503, "Hosted Shopify installation is unavailable.");
  return shopifyApi({
    apiKey, apiSecretKey, apiVersion: API_VERSION, scopes: ["read_orders"], isEmbeddedApp: true,
    hostName: new URL(process.env.VITE_APP_API_HOST || process.env.CB_API_HOST).host, logger: { level: LogSeverity.Error, log: () => {} },
  });
}

async function staffSession(token, { requireOrders = true } = {}) {
  if (!token) throw invalidSession();
  const api = sdk();
  let claims;
  let domain;
  try {
    claims = await api.session.decodeSessionToken(token);
    domain = storeDomain(new URL(claims.dest).hostname);
  } catch {
    throw invalidSession();
  }
  if (claims.dest !== `https://${domain}` || claims.iss !== `${claims.dest}/admin`
    || !claims.sub || !claims.sid || !Number.isFinite(claims.exp) || !Number.isFinite(claims.nbf)) {
    throw invalidSession();
  }
  const { session } = await api.auth.tokenExchange({
    shop: domain, sessionToken: token, requestedTokenType: RequestedTokenType.OnlineAccessToken,
  }).catch((error) => {
    const status = error.response?.code;
    if (error instanceof InvalidJwtError || status === 400) throw invalidSession();
    if ([401, 403, 404].includes(status)) throw httpError(status, "Reopen Chartbrew in Shopify admin.");
    throw httpError(503, "Shopify is temporarily unavailable. Try again.");
  });
  const user = session.onlineAccessInfo?.associated_user;
  if (String(user?.id) !== claims.sub || (requireOrders && !session.onlineAccessInfo?.associated_user_scope?.split(",").includes("read_orders"))) {
    throw httpError(403, "Ask your store owner for permission to view orders.");
  }
  const orders = requireOrders ? "orders(first: 1) { nodes { id } }" : "";
  const queryShop = (query) => request({
    url: `https://${domain}/admin/api/${API_VERSION}/graphql.json`, method: "POST", json: true, followRedirect: false,
    timeout: 10000, headers: { "X-Shopify-Access-Token": session.accessToken }, body: { query },
  });
  const shopInfo = await queryShop(`{ shop { id name plan { partnerDevelopment } } ${orders} }`).catch((error) => {
    if ([401, 403, 404].includes(error.statusCode)) throw httpError(error.statusCode, "Reopen this app in your store.");
    throw httpError(503, "Shopify is temporarily unavailable. Try again.");
  });
  if (shopInfo?.errors?.some((error) => ["THROTTLED", "INTERNAL_SERVER_ERROR"].includes(error.extensions?.code))) {
    throw httpError(503, "Shopify is temporarily unavailable. Try again.");
  }
  if (!shopInfo?.data?.shop?.id || shopInfo.errors?.length) {
    throw httpError(403, requireOrders ? "Shopify did not permit access to orders." : "Reopen this app in your store.");
  }
  return { appId: api.config.apiKey, shopId: shopInfo.data.shop.id, name: shopInfo.data.shop.name,
    development: shopInfo.data.shop.plan?.partnerDevelopment === true, domain, subject: claims.sub,
    email: user.email_verified === true ? user.email : null, owner: user.account_owner === true, canManageReports: user.account_owner === true };
}

function pack(session) {
  if (!session.accessToken || !session.refreshToken || !session.expires || !session.refreshTokenExpires
    || !session.scope?.split(",").includes("read_orders")) throw httpError(403, "Approve offline access to orders and reconnect.");
  return encrypt(JSON.stringify({ access: session.accessToken, refresh: session.refreshToken,
    expires: session.expires.getTime(), refreshExpires: session.refreshTokenExpires.getTime(), scope: session.scope }));
}

async function beginLink(staff, token) {
  if (!staff.owner) throw httpError(403, "Ask the store owner to link Chartbrew.");
  const where = { appId: staff.appId, shopId: staff.shopId };
  const code = randomBytes(32).toString("hex");
  const digest = createHash("sha256").update(code).digest("hex");
  await db.sequelize.transaction(async (transaction) => {
    await db.ShopifyInstallation.findOrCreate({ where, defaults: {
      ...where, domain: staff.domain, status: "pending", generation: randomUUID(), installedAt: new Date(),
    }, transaction });
    const install = await db.ShopifyInstallation.findOne({ where, transaction, lock: transaction.LOCK.UPDATE });
    if (install.status === "uninstalled" && await db.ShopifyReceipt.count({
      where: { ...{ appId: staff.appId, domain: staff.domain }, generation: install.generation,
        topic: ["owner/disconnect", "app/uninstalled", "shop/redact", "app/scopes_update", "customers/redact", "orders/delete"], status: ["pending", "invalidate"] }, transaction,
    })) throw httpError(409, "Store data is being removed. Try reconnecting shortly.");
    const { session } = await sdk().auth.tokenExchange({
      shop: staff.domain, sessionToken: token, requestedTokenType: RequestedTokenType.OfflineAccessToken, expiring: true,
    }).catch(() => { throw httpError(401, "Reopen Chartbrew in Shopify and approve access."); });
    const reinstall = install.status === "uninstalled";
    await install.update({
      credentials: pack(session), domain: staff.domain,
      ...(reinstall && { generation: randomUUID(), installedAt: new Date(), status: "pending", uninstalledAt: null }),
    }, { transaction });
    await db.ShopifyLink.create({ ...where, digest, generation: install.generation, subject: staff.subject,
      expiresAt: new Date(Date.now() + 10 * 60000) }, { transaction });
  });
  return code;
}

async function pendingLink(code, transaction, purpose) {
  if (typeof code !== "string" || !/^[a-f0-9]{64}$/.test(code)) {
    throw httpError(400, "Restart the connection in Shopify.");
  }
  const digest = createHash("sha256").update(code).digest("hex");
  const link = await db.ShopifyLink.findByPk(digest, { transaction, lock: transaction.LOCK.UPDATE });
  if (!link || link.purpose !== purpose || link.expiresAt <= new Date()) {
    throw httpError(410, "This link expired. Return to Shopify to get a new link.");
  }
  return link;
}

async function destination({ teamId, projectId, userId }, transaction, allowNew = false) {
  const role = await db.TeamRole.findOne({
    where: { team_id: teamId, user_id: userId }, transaction, lock: transaction.LOCK.UPDATE,
  });
  if (!adminRoles.includes(role?.role)) throw httpError(403, "A Chartbrew team admin must connect the store.");
  if (allowNew && projectId === null) return null;
  const project = await db.Project.findOne({ where: { id: projectId, team_id: teamId, ghost: false }, transaction });
  if (!project) throw httpError(403, "Select a dashboard in your team.");
  return project;
}

async function startIntent({ host, teamId, projectId, userId }) {
  const domain = storeDomain(host);
  const appId = hostedAppId();
  if (!appId) throw httpError(503, "The hosted Shopify app needs setup.");
  const code = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 10 * 60000);
  await db.sequelize.transaction(async (transaction) => {
    await destination({ teamId, projectId, userId }, transaction);
    await db.ShopifyIntent.create({ digest: createHash("sha256").update(code).digest("hex"),
      appId, domain, teamId, projectId, userId, expiresAt }, { transaction });
  });
  const target = new URL(`https://admin.shopify.com/store/${domain.split(".")[0]}/oauth/install`);
  target.searchParams.set("client_id", appId);
  return { code, expiresAt, url: target.href };
}

function authorization(link) {
  return typeof link.authorization === "string" ? JSON.parse(link.authorization) : link.authorization;
}

async function checkStarterDashboard(project, transaction) {
  if (project.public || await db.Chart.count({ where: { project_id: project.id }, transaction })) {
    throw httpError(409, "Choose an empty private dashboard for the starter report, or use your existing charts.");
  }
}

async function proposeLink({ code, intent, teamId, projectId, userId, claims = {}, purpose = "connect", starter = false }) {
  return db.sequelize.transaction(async (transaction) => {
    const link = await pendingLink(code, transaction, purpose);
    if (purpose === "report" && link.teamId !== teamId) throw httpError(403, "Choose a report from the connected team.");
    if (starter && (purpose !== "connect" || intent)) throw httpError(400, "Start the store report in Shopify.");
    const project = await destination({ teamId, projectId, userId }, transaction, starter);
    if (starter && project) await checkStarterDashboard(project, transaction);
    const install = await db.ShopifyInstallation.findOne({ where: {
      appId: link.appId, shopId: link.shopId, generation: link.generation,
    }, transaction });
    if (!install || install.status === "uninstalled") throw httpError(410, "Reconnect the store in Shopify.");
    if (intent) {
      if (typeof intent !== "string" || !/^[a-f0-9]{64}$/.test(intent)) throw httpError(400, "Restart the Shopify connection.");
      const record = await db.ShopifyIntent.findOne({ where: {
        digest: createHash("sha256").update(intent).digest("hex"), appId: link.appId, domain: install.domain,
        userId, teamId, projectId,
      }, transaction, lock: transaction.LOCK.UPDATE });
      if (!record || record.expiresAt <= new Date()) throw httpError(410, "Restart the connection from Chartbrew.");
      await record.destroy({ transaction });
    }
    if (link.userId && (link.userId !== userId || link.teamId !== teamId || link.projectId !== projectId
      || Boolean(authorization(link)?.starter) !== starter)) {
      throw httpError(409, "Restart the connection to select a different dashboard.");
    }
    const membership = await db.TeamRole.findOne({ where: { team_id: teamId, user_id: userId }, transaction });
    const expiresAt = claims.exp ? new Date(Math.min(link.expiresAt.getTime(), claims.exp * 1000)) : link.expiresAt;
    await link.update({ teamId, projectId, userId, expiresAt, authorization: {
      membershipId: membership.id, ssoTeam: claims.ssoTeam, revision: claims.revision, sessionVersion: claims.sessionVersion ?? 0, starter,
    } }, { transaction });
    return { pending: true, returnUrl: `https://admin.shopify.com/store/${install.domain.split(".")[0]}/apps/${link.appId}` };
  });
}

async function reviewLink(code, staff, transaction, purpose = "connect") {
  const link = await pendingLink(code, transaction, purpose);
  return verifyReviewer(link, staff, transaction);
}

async function verifyReviewer(link, staff, transaction) {
  const canConfirm = link.purpose === "report" ? staff.canManageReports : staff.owner;
  if (!canConfirm || staff.subject !== link.subject || staff.appId !== link.appId || staff.shopId !== link.shopId) {
    throw httpError(403, "Return to the Shopify account that started this request.");
  }
  if (link.userId) {
    const approved = authorization(link);
    const user = await db.User.findByPk(link.userId, { attributes: ["sessionVersion"], transaction });
    const membership = await db.TeamRole.findOne({ where: { team_id: link.teamId, user_id: link.userId }, transaction });
    const policy = await db.TeamSso.findByPk(link.teamId, { transaction });
    if (!approved || !user || !membership || approved.membershipId !== membership.id || approved.sessionVersion !== (user.sessionVersion ?? 0)
      || (policy?.required && !approved.ssoTeam)
      || (approved.ssoTeam && (approved.ssoTeam !== link.teamId || !policy?.active || approved.revision !== policy.revision))) {
      throw httpError(403, "Sign in to Chartbrew again to confirm this connection.");
    }
  }
  return link;
}

async function describeDestination(link, transaction) {
  const starter = authorization(link)?.starter;
  const project = await destination(link, transaction, starter);
  const team = await db.Team.findByPk(link.teamId, { attributes: ["name"], transaction });
  return { team: team.name, dashboard: project?.name ?? storeDashboardName, ...(starter && { starter: true }) };
}

async function reviewDestination(code, staff, purpose = "connect") {
  return db.sequelize.transaction(async (transaction) => {
    const link = await reviewLink(code, staff, transaction, purpose);
    return link.userId ? describeDestination(link, transaction) : { pending: true };
  });
}

async function pendingSelection(staff, transaction, requestId) {
  const install = await db.ShopifyInstallation.findOne({ where: {
    shopId: staff.shopId, appId: staff.appId, domain: staff.domain, status: "pending",
  }, attributes: ["generation"], transaction });
  if (!staff.owner || !install) return null;
  return db.ShopifyLink.findOne({ where: {
    appId: staff.appId, shopId: staff.shopId, subject: staff.subject, generation: install.generation,
    purpose: "connect", userId: { [Op.ne]: null }, expiresAt: { [Op.gt]: new Date() },
    ...(requestId && { digest: requestId }),
  }, order: [["updatedAt", "DESC"], ["digest", "DESC"]], transaction, lock: transaction.LOCK.UPDATE });
}

async function resumeConnection(staff) {
  return db.sequelize.transaction(async (transaction) => {
    const link = await pendingSelection(staff, transaction);
    if (!link) return null;
    try {
      await verifyReviewer(link, staff, transaction);
      return { ...await describeDestination(link, transaction), requestId: link.digest };
    } catch (error) {
      if (error.status === 403) return null;
      throw error;
    }
  });
}

async function createStarterReport(connection, project, userId, transaction) {
  await project.reload({ transaction, lock: transaction.LOCK.UPDATE });
  await checkStarterDashboard(project, transaction);
  const templates = new ChartTemplateController();
  const template = templates.get("shopify", "store-report");
  const charts = template.charts.filter((chart) => chart.defaultSelected !== false);
  await templates.createFromTemplate(project.team_id, "shopify", "store-report", {
    connection_id: connection.id,
    dashboard: { type: "existing", project_id: project.id },
    chart_template_ids: charts.map((chart) => chart.id),
    dataset_template_ids: [...new Set(charts.flatMap((chart) => chart.requiredDatasetIds))],
  }, { id: userId }, { transaction });
  await db.ShopifySync.findOrCreate({
    where: { connectionId: connection.id },
    defaults: { teamId: project.team_id, domain: connection.host, pendingRevision: randomUUID() },
    transaction,
  });
}

async function completeLink(code, staff, { requestId, shareReport = false } = {}) {
  return db.sequelize.transaction(async (transaction) => {
    let link;
    if (typeof requestId === "string" && /^[a-f0-9]{64}$/.test(requestId)) {
      link = await pendingSelection(staff, transaction, requestId);
      if (!link) throw httpError(410, "This selection expired. Connect the store again.");
      await verifyReviewer(link, staff, transaction);
    } else {
      link = await reviewLink(code, staff, transaction);
    }
    if (!link.userId) throw httpError(409, "Select a team and dashboard in Chartbrew first.");
    const { teamId } = link;
    const starter = authorization(link)?.starter;
    let project = await destination(link, transaction, starter);
    const install = await db.ShopifyInstallation.findOne({ where: {
      appId: link.appId, shopId: link.shopId, generation: link.generation,
    }, transaction, lock: transaction.LOCK.UPDATE });
    if (!install || install.status === "uninstalled") throw httpError(410, "Reconnect the store in Shopify.");
    if (install.teamId && install.teamId !== teamId) throw httpError(409, "This store is linked to another team.");
    if (!project) {
      if (install.status === "active") throw httpError(409, "This store is already connected. Reopen your reports.");
      project = await new ProjectController().create(link.userId, {
        team_id: teamId, name: storeDashboardName, ghost: false, public: false,
      }, { transaction });
    }
    let connection = install.connectionId && await db.Connection.findOne({ where: {
      id: install.connectionId, team_id: teamId, subType: "shopify",
    }, transaction });
    if (connection) {
      await connection.update({ project_ids: [...new Set([...(connection.project_ids || []), project.id])], active: true }, { transaction });
    } else {
      connection = await db.Connection.create({ team_id: teamId, type: "api", subType: "shopify", name: install.domain.split(".")[0].slice(0, 24),
        host: install.domain, project_ids: [project.id], authentication: { type: "shopify_installation" } }, { transaction });
    }
    if (shareReport === true && install.status === "active" && !install.allowedReportIds.includes(project.id)) {
      throw httpError(403, "Approve this report in the store’s Chartbrew integration settings first.");
    }
    await install.update({ teamId, connectionId: connection.id, status: "active",
      allowedReportIds: shareReport === true ? [...new Set([...install.allowedReportIds, project.id])] : install.allowedReportIds,
      ...(shareReport === true && { reportIds: [...new Set([...install.reportIds, project.id])] }) }, { transaction });
    await db.ShopifySync.update({ disabled: false }, { where: { connectionId: connection.id, teamId }, transaction });
    if (starter) await createStarterReport(connection, project, link.userId, transaction);
    await link.destroy({ transaction });
    return { id: connection.id, name: connection.name };
  });
}

function reconnectError() {
  return Object.assign(httpError(401, "Reconnect the store in Shopify."), { code: "SHOPIFY_RECONNECT" });
}

async function offlineToken(connection, rejectedToken) {
  return db.sequelize.transaction(async (transaction) => {
    const install = await db.ShopifyInstallation.findOne({ where: { appId: process.env.CB_SHOPIFY_CLIENT_ID,
      connectionId: connection.id, teamId: connection.team_id, domain: connection.host, status: "active" },
    transaction, lock: transaction.LOCK.UPDATE });
    if (!install?.credentials) throw reconnectError();
    const saved = JSON.parse(decrypt(install.credentials));
    if (saved.expires > Date.now() + 60000 && saved.access !== rejectedToken) return saved.access;
    if (saved.refreshExpires <= Date.now()) throw reconnectError();
    const { session } = await sdk().auth.refreshToken({ shop: install.domain, refreshToken: saved.refresh })
      .catch(() => { throw reconnectError(); });
    await install.update({ credentials: pack(session) }, { transaction });
    return session.accessToken;
  });
}

module.exports = {
  resumeConnection, destination, reviewLink, beginLink, completeLink, hostedAppId, httpError,
  offlineToken, proposeLink, reviewDestination, staffSession, startIntent,
};
