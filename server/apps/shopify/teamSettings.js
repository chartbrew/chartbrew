const reportTabs = require("./reportTabs");
const db = require("../../models/models");
const { adminRoles } = require("../../../shared/roles.json");
const { disconnectInstallation } = require("./webhooks");
const { hostedAppId, httpError } = require("./auth");

async function requireAdmin(teamId, userId, transaction) {
  const role = await db.TeamRole.findOne({ where: { team_id: teamId, user_id: userId },
    attributes: ["role"], transaction, ...(transaction && { lock: transaction.LOCK.UPDATE }) });
  if (!adminRoles.includes(role?.role)) throw httpError(403, "Only team owners and admins can manage integrations.");
}

const storeFields = ["appId", "domain", "connectionId", "status"];

function storeInfo(install) {
  return {
    domain: install.domain, connectionId: install.connectionId, connected: install.status === "active",
    appUrl: `https://admin.shopify.com/store/${install.domain.split(".")[0]}/apps/${install.appId}`,
  };
}

async function listStores(teamId, userId) {
  await requireAdmin(teamId, userId);
  const appId = hostedAppId();
  if (!appId) return { configured: false, stores: [] };

  const stores = await db.ShopifyInstallation.findAll({ where: { teamId, appId },
    attributes: storeFields, order: [["domain", "ASC"]] });
  return { configured: true, stores: stores.filter((item) => item.connectionId).map(storeInfo) };
}

async function findStore(teamId, connectionId, transaction) {
  const appId = hostedAppId();
  if (!appId || !Number.isSafeInteger(connectionId) || connectionId < 1) throw httpError(404, "Choose a connected store.");
  const install = await db.ShopifyInstallation.findOne({
    where: { appId, teamId, connectionId },
    attributes: [...storeFields, "shopId", "generation", "teamId", "reportIds", "allowedReportIds"],
    transaction, lock: transaction.LOCK.UPDATE,
  });
  if (!install) throw httpError(404, "This store is not connected to this team.");
  return install;
}

async function storeSettings(teamId, userId, connectionId, change) {
  return db.sequelize.transaction(async (transaction) => {
    await requireAdmin(teamId, userId, transaction);
    const install = await findStore(teamId, connectionId, transaction);
    const projects = await db.Project.findAll({ where: { team_id: teamId, ghost: false },
      attributes: ["id", "name", "dashboardTitle"], order: [["name", "ASC"]], transaction });
    const approvedIds = install.reportIds.filter((id) => install.allowedReportIds.includes(id));
    let sharedIds = reportTabs(projects, approvedIds, install.reportIds[0]).map((item) => item.id);
    if (change) {
      if (install.status !== "active") throw httpError(409, "Reconnect this store before changing report access.");
      const { projectId, allowed } = change;
      if (typeof allowed !== "boolean" || !projects.some((project) => project.id === projectId)) {
        throw httpError(400, "Choose a report from this team.");
      }
      const allowedReportIds = allowed ? [...new Set([...install.allowedReportIds, projectId])]
        : install.allowedReportIds.filter((id) => id !== projectId);
      sharedIds = sharedIds.filter((id) => allowedReportIds.includes(id));
      await install.update({ allowedReportIds, reportIds: sharedIds }, { transaction });
    }
    return { ...storeInfo(install), reports: projects.map((project) => ({
      id: project.id, name: project.dashboardTitle || project.name, allowed: install.allowedReportIds.includes(project.id),
      shown: sharedIds.includes(project.id), main: sharedIds[0] === project.id,
    })) };
  });
}

async function disconnectStore(teamId, userId, connectionId) {
  await db.sequelize.transaction(async (transaction) => {
    await requireAdmin(teamId, userId, transaction);
    const install = await findStore(teamId, connectionId, transaction);
    await disconnectInstallation(install, transaction);
  });
}

module.exports = { disconnectStore, listStores, storeSettings };
