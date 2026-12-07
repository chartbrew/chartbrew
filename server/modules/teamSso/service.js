const dns = require("node:dns/promises");
const { domainToASCII } = require("node:url");
const jwt = require("jsonwebtoken");
const db = require("../../models/models");
const settings = require("../../settings");
const UserController = require("../../controllers/UserController");
const { decrypt, encrypt } = require("../cbCrypto");
const store = require("./transactions");
const access = require("./access");

const clientOrigin = () => (settings.client || "http://localhost:4018").replace(/\/$/, "");
const pack = (data) => encrypt(JSON.stringify(data));
const unpack = (data) => data && JSON.parse(decrypt(data));
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

function domainName(input) {
  const domain = domainToASCII(String(input || "").trim().toLowerCase());
  if (domain.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) {
    fail("Enter a valid email domain.");
  }
  return domain;
}

async function domainVerified(row, update = false) {
  try {
    const records = await dns.resolveTxt(`_chartbrew-sso.${row.domain}`);
    if (records.some((parts) => parts.join("") === row.challenge)) return true;
  } catch (error) {
    if (!["ENODATA", "ENOTFOUND"].includes(error.code)) return false;
  }
  if (update) {
    await db.TeamSso.update({ verified: false }, { where: { team_id: row.team_id, domain: row.domain, challenge: row.challenge } });
  }
  return false;
}

async function recheckDomains() {
  const rows = await db.TeamSso.findAll({ where: { verified: true }, attributes: ["team_id", "domain", "challenge"] });
  for (const row of rows) {
    // oxlint-disable-next-line no-await-in-loop
    await domainVerified(row, true);
  }
}

function inviteClaims(token) {
  try {
    const claims = jwt.verify(token, settings.encryptionKey, { algorithms: ["HS256"] });
    if (claims.team_id && (claims.user_id || claims.role) && !claims.id && !claims.tokenType && !claims.newEmail) {
      return claims;
    }
  } catch { /* An invalid invitation cannot select a team. */ }
  return null;
}

async function inviteTeam(token) {
  const claims = inviteClaims(token);
  if (!claims) return null;
  if (claims.recipient && (!claims.jti || !await store.read(`invite:${claims.jti}`, false))) return null;
  return claims.team_id;
}

async function context({ team, project, invite, domain }) {
  let id = team;
  if (invite) id = await inviteTeam(invite);
  else if (project) id = (await db.Project.findByPk(project, { attributes: ["team_id"] }))?.team_id;
  else if (domain) {
    const rows = await db.TeamSso.findAll({ where: { domain: domainName(domain), verified: true } });
    const matches = await Promise.all(rows.map(async (row) => row.active && await domainVerified(row, true) ? row.team_id : null));
    const ids = matches.filter(Boolean);
    id = ids.length === 1 ? ids[0] : null;
  }
  if (!id || !/^\d+$/.test(String(id))) return null;
  const row = await db.TeamSso.findByPk(id);
  if (!row?.active || !await access.isEligible(id)) return null;
  return { teamId: row.team_id, required: row.required, brand: JSON.parse(row.branding || "null") };
}

async function preview(teamId) {
  const team = await db.Team.findByPk(teamId, { include: [db.TeamBusinessProfile] });
  const profile = team.TeamBusinessProfile;
  const logo = profile?.logoData ? `data:${profile.logoMimeType};base64,${profile.logoData.toString("base64")}` : null;
  return { name: profile?.businessName || team.name, logo };
}

async function freshAccount(body) {
  const controller = new UserController();
  try {
    const account = await controller.login(body.email, body.password);
    if (!account.method_id) return account;
    if (!body.otp) fail("Enter your two-factor code.", 401);
    return await controller.validate2FaLogin(account.user_id, account.method_id, body.otp, account.challenge);
  } catch (error) {
    if (error.message === "429") return fail("Too many attempts. Wait one minute, then try again.", 429);
    return fail("Check your email, password, and two-factor code.", 401);
  }
}

function configuration(row, draft) {
  const config = unpack(draft ? row?.draft : row?.active);
  if (!config) fail("The connection is unavailable. Contact your team owner.");
  return config;
}

async function exchange(input) {
  const key = `result:${input.ticket}`;
  const result = await store.read(key, false);
  if (!result || store.hash(input.proof || "") !== result.browser) fail("Start sign-in again.");
  const { teamId, revision, subject, expires } = result;
  const row = await db.TeamSso.findByPk(teamId);
  const config = configuration(row, result.test);
  if (config.revision !== revision || !await access.isEligible(teamId)) fail("The connection changed. Start again.");
  const identityId = store.hash(JSON.stringify([teamId, config.protocol, config.issuer, config.clientId || config.attribute || "", subject]));
  const existing = await db.SsoIdentity.findByPk(identityId);
  if (expires != null && expires <= Date.now()) fail("Sign-in expired. Start again.");
  let user;
  if (result.test) {
    user = await db.User.findByPk(result.owner);
  } else if (existing) {
    user = await db.User.findByPk(existing.user_id);
  } else {
    if (!input.password) return { link: true };
    user = await freshAccount(input);
  }
  const role = user && await db.TeamRole.findOne({ where: { team_id: teamId, user_id: user.id } });
  if (!role || (result.test && role.role !== "teamOwner")) fail("You need a team invitation to continue.", 403);
  if (!await store.read(key)) fail("Start sign-in again.");
  if (result.test) {
    const [updated] = await db.TeamSso.update({ tested: revision }, { where: { team_id: teamId, draft: row.draft } });
    if (!updated) fail("The draft changed. Test it again.");
    return { tested: true };
  }
  if (!existing) await db.SsoIdentity.create({ id: identityId, team_id: teamId, user_id: user.id });
  return { token: access.scopedSession(user, teamId, revision, expires, role.id), path: result.path };
}

module.exports = { recheckDomains, clientOrigin, domainName, domainVerified, context, preview, freshAccount, configuration, exchange, pack, unpack, fail, inviteClaims, inviteTeam };
