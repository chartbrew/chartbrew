const { randomUUID } = require("node:crypto");
const rateLimit = require("express-rate-limit");
const db = require("../models/models");
const verifyToken = require("../modules/verifyToken");
const access = require("../modules/teamSso/access");
const service = require("../modules/teamSso/service");
const protocols = require("../modules/teamSso/protocols");
const store = require("../modules/teamSso/transactions");
const mail = require("../modules/mail");

function audit(action, teamId, userId) {
  console.info(JSON.stringify({ event: "team_sso", action, teamId, userId })); // eslint-disable-line
}

function handle(fn) {
  return async (req, res) => {
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    try {
      return await fn(req, res);
    } catch (error) {
      audit("request_failed", req.params.teamId, req.user?.id);
      if (req.route.path === "/sso/:teamId/start/:ticket") {
        return res.redirect(303, `${service.clientOrigin()}/login#sso-error`);
      }
      return res.status(error.status || 400).json({ error: error.status ? error.message : "The request failed. Check the connection and try again." });
    }
  };
}

module.exports = (app) => {
  const limit = rateLimit({ windowMs: 60000, max: 60 });
  const sensitive = rateLimit({ windowMs: 60000, max: 10 });
  const manage = "/sso/manage/:teamId";
  const owner = async (req, res, next) => {
    const role = await db.TeamRole.findOne({ where: { team_id: req.params.teamId, user_id: req.user.id } });
    if (role?.role !== "teamOwner") return res.sendStatus(403);
    if (!await access.isEligible(role.team_id)) return res.sendStatus(403);
    [req.policy] = await db.TeamSso.findOrCreate({ where: { team_id: role.team_id } });
    return next();
  };

  app.get("/sso/:teamId/metadata", limit, handle((req, res) => {
    if (!/^[1-9]\d*$/.test(req.params.teamId)) return res.sendStatus(404);
    return res.type("application/xml").send(protocols.metadata(req.params.teamId));
  }));
  app.get("/sso/:teamId/session", verifyToken, handle((req, res) => res.json({ verified: req.ssoTeam === Number(req.params.teamId) })));
  app.post("/sso/context", limit, handle(async (req, res) => res.json(await service.context(req.body))));
  app.get(manage, verifyToken, owner, handle(async (req, res) => {
    const row = req.policy;
    const preview = await service.preview(row.team_id);
    return res.json({
      ...protocols.endpoints(row.team_id), draft: service.unpack(row.draft)?.protocol,
      active: service.unpack(row.active)?.protocol, tested: Boolean(row.tested), required: row.required,
      domain: row.domain, verified: row.verified, challenge: row.challenge,
      hasRecovery: Boolean(row.recovery?.length), preview, previewVersion: store.hash(JSON.stringify(preview)),
      brand: JSON.parse(row.branding || "null"),
    });
  }));
  app.put(`${manage}/draft`, verifyToken, owner, handle(async (req, res) => {
    const config = protocols.configure(req.body);
    await req.policy.update({ draft: service.pack({ ...config, revision: randomUUID() }), tested: null });
    audit("draft_saved", req.policy.team_id, req.user.id);
    return res.sendStatus(204);
  }));
  app.post(`${manage}/activate`, verifyToken, owner, handle(async (req, res) => {
    const row = req.policy;
    const config = service.configuration(row, true);
    if (config.revision !== row.tested) service.fail("Test this draft before activation.");
    const [updated] = await db.TeamSso.update({
      active: row.draft, revision: config.revision, draft: null, tested: null,
    }, { where: { team_id: row.team_id, draft: row.draft, tested: row.tested } });
    if (!updated) service.fail("The draft changed. Test it again.");
    audit("activated", row.team_id, req.user.id);
    return res.sendStatus(204);
  }));
  app.post(`${manage}/publish`, verifyToken, owner, handle(async (req, res) => {
    const brand = await service.preview(req.policy.team_id);
    if (store.hash(JSON.stringify(brand)) !== req.body.previewVersion) service.fail("The profile changed. Preview it again.");
    await req.policy.update({ branding: JSON.stringify(brand) });
    audit("branding_published", req.policy.team_id, req.user.id);
    return res.sendStatus(204);
  }));
  app.post(`${manage}/domain`, verifyToken, owner, handle(async (req, res) => {
    const domain = req.body.domain ? service.domainName(req.body.domain) : null;
    const changed = await db.sequelize.transaction(async (transaction) => {
      const row = await db.TeamSso.findByPk(req.policy.team_id, { transaction, lock: true });
      if (row.domain === domain) return false;
      await row.update({ domain, verified: false, challenge: domain ? store.random() : null }, { transaction });
      return true;
    });
    if (changed) audit("domain_changed", req.policy.team_id, req.user.id);
    return res.sendStatus(204);
  }));
  app.post(`${manage}/verify-domain`, verifyToken, owner, handle(async (req, res) => {
    const { domain, challenge, team_id } = req.policy;
    if (!domain || !await service.domainVerified(req.policy)) service.fail("Add the DNS record, then try again.");
    await db.TeamSso.update({ verified: true }, { where: { team_id, domain, challenge } });
    return res.sendStatus(204);
  }));
  app.post(`${manage}/codes`, verifyToken, owner, handle(async (req, res) => {
    const codes = Array.from({ length: 5 }, store.random);
    await req.policy.update({ recovery: codes.map(store.hash) });
    audit("recovery_codes_replaced", req.policy.team_id, req.user.id);
    return res.json({ codes });
  }));
  app.put(`${manage}/enforcement`, verifyToken, owner, handle(async (req, res) => {
    if (typeof req.body.required !== "boolean") service.fail("Select a sign-in requirement.");
    if (req.ssoTeam !== req.policy.team_id || !req.policy.recovery?.length || req.body.saved !== true) {
      service.fail("Sign in with your provider and save your recovery codes first.");
    }
    const [updated] = await db.TeamSso.update({ required: req.body.required === true }, {
      where: { team_id: req.ssoTeam, revision: req.sessionClaims.revision },
    });
    if (!updated) service.fail("The connection changed. Sign in again.");
    audit("enforcement_changed", req.ssoTeam, req.user.id);
    return res.sendStatus(204);
  }));
  app.post("/sso/:teamId/recover", sensitive, handle(async (req, res) => {
    const user = await service.freshAccount(req.body);
    const hash = store.hash(req.body.code || "");
    const role = await db.TeamRole.findOne({ where: { team_id: req.params.teamId, user_id: user.id } });
    if (role?.role !== "teamOwner") service.fail("Use the team owner's account.", 403);
    await db.sequelize.transaction(async (transaction) => {
      const row = await db.TeamSso.findByPk(req.params.teamId, { transaction, lock: true });
      if (!row?.recovery?.includes(hash)) service.fail("Check the recovery code.", 403);
      await row.update({ required: false, active: null, revision: null, recovery: null, draft: null, tested: null }, { transaction });
    });
    audit("recovered", req.params.teamId, user.id);
    try {
      await mail.ssoRecovery(user.email);
    } catch {
      audit("recovery_notification_failed", req.params.teamId, user.id);
      return res.json({ warning: "Access restored. The notification email could not be sent." });
    }
    return res.sendStatus(204);
  }));

  async function prepare(req, res, test) {
    const teamId = Number(req.params.teamId);
    if (!await access.isEligible(teamId)) return res.sendStatus(403);
    const config = service.configuration(await db.TeamSso.findByPk(teamId), test);
    if (!/^[a-f0-9]{64}$/.test(req.body.browser)) service.fail("Start sign-in again.");
    const path = new URL(req.body.path || "/", service.clientOrigin());
    if (path.pathname.startsWith("//") || path.origin !== new URL(service.clientOrigin()).origin) service.fail("Invalid return address.");
    const ticket = await store.issue({ purpose: "start", teamId, test, owner: test ? req.user.id : null,
      browser: req.body.browser, revision: config.revision, path: path.pathname + path.search });
    return res.json({ url: protocols.endpoints(teamId).callbackUrl.replace(/callback$/, "start/") + ticket });
  }
  app.post(`${manage}/test`, sensitive, verifyToken, owner, handle((req, res) => prepare(req, res, true)));
  app.post("/sso/:teamId/login", limit, handle((req, res) => prepare(req, res, false)));
  app.get("/sso/:teamId/start/:ticket", limit, handle(async (req, res) => {
    const flow = await store.read(req.params.ticket);
    if (flow?.purpose !== "start" || flow.teamId !== Number(req.params.teamId)) service.fail("Start sign-in again.");
    const config = service.configuration(await db.TeamSso.findByPk(flow.teamId), flow.test);
    if (config.revision !== flow.revision) service.fail("The connection changed. Start again.");
    const cookie = store.random();
    Object.assign(flow, { purpose: "callback", cookie: store.hash(cookie), nonce: store.random(), verifier: store.random(), requestId: `_${store.random()}` });
    const state = await store.issue(flow);
    const target = await protocols.start(config, flow, state);
    const callbackUrl = new URL(protocols.endpoints(flow.teamId).callbackUrl);
    const secure = callbackUrl.protocol === "https:";
    res.cookie(`cbSso_${state}`, cookie, { httpOnly: true, secure: secure || config.protocol === "saml", sameSite: config.protocol === "saml" ? "none" : "lax",
      maxAge: store.lifetime, path: callbackUrl.pathname });
    return res.redirect(target);
  }));
  const callback = handle(async (req, res) => {
    const teamId = Number(req.params.teamId);
    const state = req.method === "GET" ? req.query.state : req.body.RelayState;
    try {
      const flow = await store.read(state);
      if (flow?.purpose !== "callback" || flow.teamId !== teamId || store.hash(req.cookies[`cbSso_${state}`] || "") !== flow.cookie) {
        service.fail("Start sign-in again.");
      }
      const config = service.configuration(await db.TeamSso.findByPk(teamId), flow.test);
      if (flow.revision !== config.revision || (req.method === "GET") !== (config.protocol === "oidc")) service.fail("Start sign-in again.");
      const { subject, expires } = await protocols.finish(config, flow, req, state);
      if (typeof subject !== "string" || !subject || (expires !== undefined && !(expires > Date.now()))) service.fail("Invalid identity.");
      const ticket = store.random();
      await store.put(`result:${ticket}`, { ...flow, subject, expires });
      return res.redirect(303, `${service.clientOrigin()}/login#sso=${ticket}`);
    } catch {
      audit("sign_in_failed", teamId);
      return res.redirect(303, `${service.clientOrigin()}/login#sso-error`);
    }
  });
  app.get("/sso/:teamId/callback", limit, callback);
  app.post("/sso/:teamId/callback", limit, callback);
  app.post("/sso/exchange", sensitive, handle(async (req, res) => res.json(await service.exchange(req.body))));
  return (_req, _res, next) => next();
};
