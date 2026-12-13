const reportTabs = require("./reportTabs");
const { createHash, randomBytes } = require("node:crypto");
const settings = require("../../settings");
const db = require("../../models/models");
const { destination, httpError, reviewLink } = require("./auth");

async function activeInstallation(staff, transaction) {
  const install = await db.ShopifyInstallation.findOne({
    where: { appId: staff.appId, shopId: staff.shopId, domain: staff.domain, status: "active" },
    transaction, ...(transaction && { lock: transaction.LOCK.UPDATE }),
  });
  if (!install || !await db.Connection.count({ where: {
    id: install.connectionId, team_id: install.teamId, subType: "shopify", active: true,
  }, transaction })) return null;
  return install;
}

async function requireInstallation(staff, transaction) {
  const install = await activeInstallation(staff, transaction);
  if (!install) throw httpError(409, "Connect this store to Chartbrew first.");
  return install;
}

function requireManager(staff) {
  if (!staff.canManageReports) throw httpError(403, "Ask a store admin to manage reports.");
}

async function list(staff) {
  const install = await activeInstallation(staff);
  const view = { connected: Boolean(install), name: staff.name, owner: staff.owner,
    canManageReports: staff.canManageReports, reports: [] };
  if (!install) return view;
  const shared = install.reportIds.filter((id) => install.allowedReportIds.includes(id));
  const ids = staff.canManageReports ? install.allowedReportIds : shared;
  const projects = ids.length ? await db.Project.findAll({ where: { id: ids, team_id: install.teamId, ghost: false },
    attributes: ["id", "name", "dashboardTitle"], order: [["name", "ASC"]] }) : [];
  view.reports = reportTabs(projects, shared, install.reportIds[0])
    .map((project) => ({ id: project.id, name: project.dashboardTitle || project.name }));
  if (view.reports.length && await db.ShopifySync.count({ where: {
    connectionId: install.connectionId, teamId: install.teamId, disabled: false, publishedRevision: null,
  } })) {
    const preparing = await db.ShopifyTemplateItem.findAll({
      where: { connectionId: install.connectionId, projectId: shared },
      attributes: ["projectId"], group: ["projectId"], raw: true,
    });
    const ids = new Set(preparing.map((item) => item.projectId));
    for (const report of view.reports) {
      if (ids.has(report.id)) report.preparing = true;
    }
  }
  if (staff.canManageReports) {
    view.available = projects.filter((project) => !shared.includes(project.id))
      .map((project) => ({ id: project.id, name: project.dashboardTitle || project.name }));
    view.settingsUrl = new URL(`/integrations/shopify/${install.connectionId}?team=${install.teamId}`, settings.client).href;
    view.createUrl = new URL(`/connections/${install.connectionId}/templates?team=${install.teamId}`, settings.client).href;
    for (const report of view.reports) {
      report.editUrl = new URL(`/dashboard/${report.id}?team=${install.teamId}`, settings.client).href;
    }
  }
  return view;
}

async function beginShare(staff) {
  requireManager(staff);
  return db.sequelize.transaction(async (transaction) => {
    const install = await requireInstallation(staff, transaction);
    const code = randomBytes(32).toString("hex");
    await db.ShopifyLink.create({
      digest: createHash("sha256").update(code).digest("hex"), purpose: "report",
      appId: install.appId, shopId: install.shopId, generation: install.generation,
      teamId: install.teamId, subject: staff.subject, expiresAt: new Date(Date.now() + 600000),
    }, { transaction });
    return { code, teamId: install.teamId };
  });
}

async function change(staff, action, { projectId, code }) {
  requireManager(staff);
  return db.sequelize.transaction(async (transaction) => {
    const install = await requireInstallation(staff, transaction);
    if (install.reportInstance) throw httpError(409, "The Chartbrew connection changed. Reopen the reports.");
    if (action === "show" || action === "share") {
      let id = projectId;
      if (action === "share") {
        const link = await reviewLink(code, staff, transaction, "report");
        if (!link.userId || link.teamId !== install.teamId || link.generation !== install.generation) {
          throw httpError(409, "Choose a report in Chartbrew first.");
        }
        id = (await destination(link, transaction)).id;
        await link.destroy({ transaction });
      }
      if (!install.allowedReportIds.includes(id) || !await db.Project.count({
        where: { id, team_id: install.teamId, ghost: false }, transaction,
      })) throw httpError(403, "Ask a Chartbrew team admin to approve this report for the store.");
      await install.update({ allowedReportIds: install.allowedReportIds, reportIds: [...new Set([...install.reportIds, id])] }, { transaction });
      return;
    }
    if (!["main", "remove"].includes(action) || !install.reportIds.includes(projectId)) {
      throw httpError(404, "Choose a report shared with this store.");
    }
    let remaining = install.reportIds.filter((id) => id !== projectId);
    if (action === "main") {
      if (!install.allowedReportIds.includes(projectId)) throw httpError(403, "Choose an approved report.");
      remaining.unshift(projectId);
    } else if (install.reportIds[0] === projectId && remaining.length > 1) {
      const projects = await db.Project.findAll({ where: { team_id: install.teamId, ghost: false, id: remaining },
        attributes: ["id", "name", "dashboardTitle"], transaction });
      remaining = reportTabs(projects, remaining.filter((id) => install.allowedReportIds.includes(id)), null).map((item) => item.id);
    }
    await install.update({ allowedReportIds: install.allowedReportIds, reportIds: remaining }, { transaction });
  });
}

async function sharedProject(staff, projectId) {
  const install = await requireInstallation(staff);
  if (install.reportIds.includes(projectId) && install.allowedReportIds.includes(projectId)) {
    const project = await db.Project.findOne({ where: { id: projectId, team_id: install.teamId, ghost: false },
      attributes: ["id", "team_id"] });
    if (project) return project;
  }
  throw httpError(404, "This report is no longer shared with this store.");
}

module.exports = { beginShare, change, list, sharedProject };
