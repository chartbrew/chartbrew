const { Op } = require("sequelize");
const jwt = require("jsonwebtoken");
const crypto = require("node:crypto");

const db = require("../../models/models");
const settings = require("../../settings");

const signingKey = () => crypto.createHmac("sha256", settings.encryptionKey).update("chartbrew.team-sso.session").digest();

// Cloud supplies the team's subscription decision here.
async function isEligible() {
  return true;
}

function scopedSession(user, teamId, revision, expires, membershipId) {
  return jwt.sign({
    id: user.id, sessionVersion: user.sessionVersion, ssoTeam: teamId, membershipId, revision,
    exp: Math.floor(Math.min(Date.now() + 8 * 3600000, expires ?? Infinity) / 1000),
  }, signingKey(), { algorithm: "HS256", audience: "team-sso", jwtid: crypto.randomUUID() });
}

function verifyScoped(token) {
  return jwt.verify(token, signingKey(), { algorithms: ["HS256"], audience: "team-sso" });
}

async function requestTeam(req) {
  const route = req.route?.path || "";
  if (route.startsWith("/apps/slack/")) {
    if (route === "/apps/slack/auth/complete") return req.body?.team_id;
    const id = req.params?.integrationId || (route.endsWith("/upgrade") && req.params?.id);
    if (id) return (await db.Integration.findByPk(id, { attributes: ["team_id"] }))?.team_id;
  }
  if (route === "/oauth/consent/:id" && req.method === "POST") return req.body?.teamId;
  if (req.params?.brewName) {
    const project = await db.Project.findOne({ where: { brewName: req.params?.brewName }, attributes: ["team_id"] });
    return project?.team_id;
  }
  if (req.params?.chart_id && !req.params?.project_id && !req.params?.team_id) {
    const chart = await db.Chart.findByPk(req.params?.chart_id, { attributes: ["project_id"] });
    const project = chart && await db.Project.findByPk(chart.project_id, { attributes: ["team_id"] });
    return project?.team_id;
  }
  if (route.startsWith("/team/:id")) return req.params?.id;
  if (req.params?.team_id || req.params?.teamId) return req.params?.team_id || req.params?.teamId;
  if (route.startsWith("/project/") && (req.params?.project_id || req.params?.id)) {
    const project = await db.Project.findByPk(req.params?.project_id || req.params?.id, { attributes: ["team_id"] });
    return project?.team_id;
  }
  if (route === "/project" && req.method === "POST") return req.body?.team_id;
  if (route.startsWith("/ai/")) {
    const ids = [req.body?.teamId, req.query?.teamId].filter(Boolean).map(String);
    if (new Set(ids).size > 1) throw new Error("Conflicting teams.");
    return ids[0];
  }
  return null;
}

async function authorize(req, claims) {
  const scoped = claims.ssoTeam;
  if (req.body?.targetProjectId) {
    const target = await db.Project.findByPk(req.body.targetProjectId, { attributes: ["team_id"] });
    if (scoped && Number(target?.team_id) !== scoped) return false;
    if (!scoped && target && (await db.TeamSso.findByPk(target.team_id, { attributes: ["required"] }))?.required) return false;
  }
  const route = req.route?.path || "";
  if (scoped) {
    const [policy, membership] = await Promise.all([
      db.TeamSso.findByPk(scoped), db.TeamRole.findOne({ where: { team_id: scoped, user_id: claims.id } }),
    ]);
    if (!membership || membership.id !== claims.membershipId || !policy?.active || policy.revision !== claims.revision || !await module.exports.isEligible(scoped)) return false;
    if (route === "/user/relog" || (route === "/team" && req.method === "GET")) return true;
    if (route.startsWith("/sso/manage/")) return Number(req.params?.teamId) === scoped;
    return Number(await requestTeam(req)) === scoped;
  }
  const teamId = await requestTeam(req);
  if (!teamId) return true;
  if (!/^[1-9]\d*$/.test(String(teamId)) || !Number.isSafeInteger(Number(teamId))) {
    throw Object.assign(new Error("Choose a valid team."), { status: 400 });
  }
  const policy = await db.TeamSso.findByPk(teamId, { attributes: ["required"] });
  return !policy?.required;
}

async function listFilter(resource = "team") {
  const policies = await db.TeamSso.findAll({ where: { required: true }, attributes: ["team_id"], raw: true });
  if (!policies.length) return {};
  const teams = policies.map((policy) => policy.team_id);
  if (resource === "chart") {
    const projects = await db.Project.findAll({ where: { team_id: teams }, attributes: ["id"], raw: true });
    return projects.length ? { project_id: { [Op.notIn]: projects.map((project) => project.id) } } : {};
  }
  return { team_id: { [Op.notIn]: teams } };
}

async function visiblePins(pins, scoped) {
  if (!pins?.length) return pins;
  if (scoped) return pins.filter((pin) => pin.team_id === scoped);
  const protectedTeams = await db.TeamSso.findAll({
    where: { team_id: pins.map((pin) => pin.team_id), required: true }, attributes: ["team_id"], raw: true,
  });
  const hidden = new Set(protectedTeams.map((team) => team.team_id));
  return pins.filter((pin) => !hidden.has(pin.team_id));
}

async function visibleTeams(teams, scoped) {
  const visible = scoped ? teams.filter((team) => Number(team.id) === scoped) : teams;
  if (!visible.length) return [];
  const policies = await db.TeamSso.findAll({ where: { team_id: visible.map((team) => team.id) }, attributes: ["team_id", "required", "revision"] });
  return visible.filter((team) => {
    const policy = policies.find((row) => row.team_id === team.id);
    if (policy?.required && !scoped) return false;
    if (policy?.revision) team.setDataValue("ssoEnabled", true);
    return true;
  });
}

module.exports = { isEligible, scopedSession, verifyScoped, authorize, visibleTeams, visiblePins, listFilter };
