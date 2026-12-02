const { AsyncLocalStorage } = require("node:async_hooks");
const { randomUUID } = require("node:crypto");

const context = new AsyncLocalStorage();
const sensitiveRoute =
  /(?:^\/(?:mcp|oauth|api\/v1|ai|project|chart|connection)(?:\/|$)|\/(?:apikey|invite|invited|members?|role|connections?|datasets|dataRequests|export|query|image|snapshot|share|embedded)(?:\/|$)|^\/team\/(?:user\/|:id$))/;

function safeId(value) {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  return /^(?:[1-9]\d{0,15}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.test(String(value))
    ? value
    : undefined;
}

function setAuditActor(userId, teamId) {
  const current = context.getStore();
  if (current) Object.assign(current, { userId: safeId(userId), teamId: safeId(teamId) });
}

function securityRequestAudit(req, res, next) {
  const requestId = randomUUID();
  req.id = requestId;
  res.set("X-Request-Id", requestId);
  const current = { requestId };
  res.once("close", () => {
    const route = req.route?.path;
    if (typeof route !== "string" || !sensitiveRoute.test(route)) return;
    const params = req.params || {};
    const teamRoute = route === "/team/:id" || route.startsWith("/team/:id/");
    const projectRoute = route === "/project/:id" || route.startsWith("/project/:id/");
    const targetId =
      route === "/team/:id/role" ? req.body?.user_id : params.userId || params.user_id;
    const event = {
      event: "security_http_request",
      timestamp: new Date().toISOString(),
      ...current,
      method: req.method,
      route,
      userId: current.userId || safeId(req.user?.id),
      action: res.locals.auditAction,
      tool: res.locals.auditTool,
      affectedTeamId: safeId(res.locals.auditTeamId),
      requestedTeamId: safeId(teamRoute ? params.id : params.team_id),
      projectId: safeId(projectRoute ? params.id : params.project_id),
      chartId: safeId(params.chart_id),
      datasetId: safeId(params.dataset_id),
      connectionId: safeId(params.connection_id),
      dataRequestId: safeId(route.includes("/dataRequests/:id") ? params.id : undefined),
      targetUserId: safeId(targetId),
      credentialId: safeId(req.apiKeyAccess?.oauthGrantId || req.apiKeyAccess?.apiKeyId),
      targetCredentialId: safeId(
        res.locals.auditCredentialId || params.keyId || (route.startsWith("/oauth/") && params.id),
      ),
      statusCode: res.headersSent ? res.statusCode : null,
      finished: res.writableFinished,
    };
    console.info(JSON.stringify(event)); // oxlint-disable-line no-console
  });
  return context.run(current, next);
}

module.exports = { securityRequestAudit, setAuditActor, currentRequest: () => context.getStore() };
