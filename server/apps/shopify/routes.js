const privacy = require("./privacy");
const { disconnect } = require("./webhooks");
const { assertShopAccess } = require("./billing");
const express = require("express");
const path = require("node:path");
const settings = require("../../settings");
const kpiFont = require("../../../shared/visualization/kpiFont.json");
const verifyToken = require("../../modules/verifyToken");
const { isSourceServerEnabled } = require("../../sources/sourceAvailability");
const { storeDomain } = require("../../sources/plugins/shopify/shopify.client");
const auth = require("./auth");
const teamSettings = require("./teamSettings");
const sharedReports = require("./sharedReports");
const reportView = require("./reportView");

const reportManagers = require("./reportManagers");
const instances = require("./instances");

function handler(action) {
  return async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      if (!isSourceServerEnabled({ id: "shopify", type: "api" })) {
        throw auth.httpError(503, "Shopify is unavailable on this server.");
      }
      await action(req, res);
    } catch (error) {
      const status = error.status || 500;
      if (error.code === "SHOPIFY_INVALID_SESSION") res.set("X-Shopify-Retry-Invalid-Session-Request", "1");
      res.status(status).json({ error: error.publicMessage || "Could not load Shopify. Open the app and try again." });
    }
  };
}

function merchant(action, { requiresPlan = true, requireOrders = true, checkReportManager = false } = {}) {
  return handler(async (req, res) => {
    const token = /^Bearer ([^ ]+)$/.exec(req.get("Authorization") || "")?.[1];
    const staff = await auth.staffSession(token, { requireOrders });
    if (checkReportManager) {
      staff.reportPermission = await reportManagers.permission(staff);
      staff.canManageReports = ["manager", "owner"].includes(staff.reportPermission);
    }
    if (requiresPlan) await assertShopAccess(staff);
    return action(req, res, staff, token);
  });
}

module.exports = (app) => {
  const clientBuild = path.resolve(__dirname, "../../../client/dist");
  app.get("/apps/shopify/viewer/assets/kpi.woff2", (_req, res) => res.sendFile(require.resolve(kpiFont.file)));
  app.use("/apps/shopify/viewer/assets", express.static(path.join(clientBuild, "assets"), { index: false }));
  const pages = ["", "/manage", "/settings", "/about"].map((path) => `/apps/shopify/home${path}`);
  app.get([...pages, "/apps/shopify/viewer/report", "/apps/shopify/viewer/instance"], handler((req, res) => {
    const id = auth.hostedAppId();
    const instanceViewer = req.path.endsWith("/viewer/instance");
    if (!instanceViewer && !id) throw auth.httpError(503, "The hosted Shopify app needs setup.");
    let domain;
    try {
      domain = storeDomain(req.query.shop);
    } catch {
      throw auth.httpError(400, "Open Chartbrew from your Shopify admin.");
    }
    res.removeHeader("X-Frame-Options");
    res.set("Content-Security-Policy", [
      "default-src 'self'", "script-src 'self' https://cdn.shopify.com",
      "style-src 'self' 'unsafe-inline' https://cdn.shopify.com", "font-src 'self' https://cdn.shopify.com",
      "frame-src 'self' https:", "img-src 'self' https://cdn.shopify.com data:", "connect-src 'self' https://cdn.shopify.com",
      `frame-ancestors 'self' https://${domain} https://admin.shopify.com ${instanceViewer ? instances.httpsOrigin(req.query.parent) : ""}`, "object-src 'none'", "base-uri 'none'",
    ].join("; "));
    res.set("Referrer-Policy", "no-referrer");
    if (instanceViewer || req.path.endsWith("/viewer/report")) {
      return res.sendFile(path.join(clientBuild, "shopify-report.html"));
    }
    return res.type("html").send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="shopify-api-key" content="${id}">
  <title>Chartbrew · Store report</title>
  <link rel="stylesheet" href="/apps/shopify/home.css">
  <script src="https://cdn.shopify.com/shopifycloud/app-bridge.js"></script>
  <script src="https://cdn.shopify.com/shopifycloud/polaris-2.js"></script>
  <script type="module" src="/apps/shopify/home.js"></script>
</head>
<body>
  <s-app-nav></s-app-nav>
  <s-page heading="Reports" inlineSize="large">
    <div role="status" id="status"></div>
    <div id="report" aria-busy="true">
      <div class="loading">
        <s-spinner accessibilityLabel="Loading Chartbrew"></s-spinner>
      </div>
    </div>
  </s-page>
</body>
</html>`);
  }));
  for (const file of ["home.js", "home-ui.js", "home.css"]) {
    app.get(`/apps/shopify/${file}`, (_req, res) => res.sendFile(path.join(__dirname, file)));
  }
  app.get("/apps/shopify/home-logo.png", (_req, res) => {
    res.sendFile(path.resolve(__dirname, "../../email-templates/emails/static/logo-light.png"));
  });

  app.get("/apps/shopify/config", handler((_req, res) => {
    res.json({ clientId: auth.hostedAppId() });
  }));
  app.get("/team/:team_id/shopify/stores", verifyToken, handler(async (req, res) => {
    res.json(await teamSettings.listStores(Number(req.params.team_id), req.user.id));
  }));
  app.route("/team/:team_id/shopify/stores/:connectionId")
    .all(verifyToken)
    .get(handler(async (req, res) => {
      res.json(await teamSettings.storeSettings(Number(req.params.team_id), req.user.id, Number(req.params.connectionId)));
    }))
    .patch(handler(async (req, res) => {
      res.json(await teamSettings.storeSettings(Number(req.params.team_id), req.user.id, Number(req.params.connectionId), req.body));
    }))
    .delete(handler(async (req, res) => {
      await teamSettings.disconnectStore(Number(req.params.team_id), req.user.id, Number(req.params.connectionId));
      res.json({ disconnected: true });
    }));
  app.post("/apps/shopify/disconnect", merchant(async (_req, res, staff) => {
    await disconnect(staff);
    res.json({ disconnected: true });
  }, { requiresPlan: false }));
  app.post("/apps/shopify/privacy", merchant(async (req, res, staff) => {
    if (!req.body.deliveryId) return res.json(await privacy.requests(staff));
    return res.json(await privacy.disclosure(staff, req.body.deliveryId, req.body.completed === true));
  }, { requiresPlan: false, requireOrders: false }));
  app.post("/apps/shopify/link", merchant(async (_req, res, staff, token) => {
    const code = await auth.beginLink(staff, token);
    const url = new URL("/integrations/shopify/link", settings.client);
    url.hash = new URLSearchParams({ shopifyLink: code, shop: staff.domain }).toString();
    res.json({ code, url: url.href });
  }));
  app.post("/team/:team_id/shopify/intent", verifyToken, handler(async (req, res) => {
    res.json(await auth.startIntent({ host: req.body.domain, teamId: Number(req.params.team_id),
      projectId: Number(req.body.projectId), userId: req.user.id }));
  }));
  app.post("/team/:team_id/shopify/link", verifyToken, handler(async (req, res) => {
    res.json(await auth.proposeLink({
      code: req.body.code, intent: req.body.intent, userId: req.user.id, claims: req.sessionClaims,
      teamId: Number(req.params.team_id), projectId: req.body.projectId === null ? null : Number(req.body.projectId),
      starter: req.body.starter === true,
    }));
  }));
  app.post("/apps/shopify/link/review", merchant(async (req, res, staff) => {
    res.json(await auth.reviewDestination(req.body.code, staff));
  }));
  app.post("/apps/shopify/link/confirm", merchant(async (req, res, staff) => {
    await auth.completeLink(req.body.code, staff, { requestId: req.body.requestId, shareReport: req.body.shareReport });
    res.json({ connected: true });
  }));
  app.post("/apps/shopify/reports", merchant(async (_req, res, staff) => {
    try {
      await assertShopAccess(staff);
    } catch (error) {
      if (![402, 503].includes(error.status)) throw error;
      return res.json({ billingMessage: error.publicMessage, temporary: error.status === 503, owner: staff.owner, reports: [], connected: false });
    }
    const remote = await instances.current(staff);
    if (remote) return res.json({ ...await instances.list(staff, remote), reportPermission: staff.reportPermission });
    const view = await sharedReports.list(staff);
    if (!view.connected && staff.owner) {
      view.selection = await auth.resumeConnection(staff);
      view.canRegister = settings.signupRestricted !== "1" && settings.teamRestricted !== "1";
    }
    res.json({ ...view, reportPermission: staff.reportPermission });
  }, { requiresPlan: false, requireOrders: false, checkReportManager: true }));
  app.post("/apps/shopify/report-managers", merchant(async (req, res, staff) => {
    res.json(await reportManagers.manage(staff, req.body));
  }, { requiresPlan: false, requireOrders: false }));
  app.post("/apps/shopify/instance-settings", merchant(async (req, res, staff) => {
    res.json(await instances.settings(staff, req.body));
  }, { requiresPlan: false, requireOrders: false }));
  app.post("/apps/shopify/reports/add", merchant(async (_req, res, staff) => {
    const { code, teamId } = await sharedReports.beginShare(staff);
    const url = new URL("/integrations/shopify/link", settings.client);
    url.hash = new URLSearchParams({ shopifyLink: code, shop: staff.domain, reportTeam: teamId }).toString();
    res.json({ code, url: url.href });
  }, { requireOrders: false, checkReportManager: true }));
  app.post("/team/:team_id/shopify/share-report", verifyToken, handler(async (req, res) => {
    res.json(await auth.proposeLink({ code: req.body.code, purpose: "report", userId: req.user.id,
      claims: req.sessionClaims, teamId: Number(req.params.team_id), projectId: Number(req.body.projectId) }));
  }));
  app.post("/apps/shopify/reports/review", merchant(async (req, res, staff) => {
    res.json(await auth.reviewDestination(req.body.code, staff, "report"));
  }, { requireOrders: false, checkReportManager: true }));
  app.post("/apps/shopify/reports/change", merchant(async (req, res, staff) => {
    const remote = await instances.forRequest(staff, req.body.source);
    if (remote) await instances.change(staff, remote, req.body);
    else await sharedReports.change(staff, req.body.action, req.body);
    res.json({ saved: true });
  }, { requireOrders: false, checkReportManager: true }));
  app.post("/apps/shopify/reports/view", merchant(async (req, res, staff) => {
    const remote = await instances.forRequest(staff, req.body.source);
    if (remote) return res.json(await instances.view(staff, remote, req.body));
    const result = await reportView(staff, req.body);
    await instances.forRequest(staff, req.body.source);
    return res.json(result);
  }, { requireOrders: false }));
  return (_req, _res, next) => next();
};
