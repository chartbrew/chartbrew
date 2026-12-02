import express from "express";
import request from "supertest";
import { afterEach, expect, it, vi } from "vitest";

const { securityRequestAudit, setAuditActor } = require("../../modules/securityRequestAudit");
const { logOutboundSecurityEvent } = require("../../modules/outboundSecurityAudit");

afterEach(() => vi.restoreAllMocks());

it("correlates a blocked request with its actor without recording private URL values", async () => {
  const http = vi.spyOn(console, "info").mockImplementation(() => {});
  const outbound = vi.spyOn(console, "warn").mockImplementation(() => {});
  const app = express();
  app.use(securityRequestAudit);
  app.get("/team/:team_id/connections/:connection_id/test", (req, res) => {
    setAuditActor(42, 7);
    logOutboundSecurityEvent({
      reason: "private_network",
      targetUrl: "https://host/private-secret",
    });
    res.sendStatus(403);
  });
  const result = await request(app)
    .get("/team/7/connections/12/test?private-secret")
    .set("X-Request-Id", "untrusted");
  const requestId = result.headers["x-request-id"];
  expect(requestId).not.toBe("untrusted");
  expect(JSON.parse(http.mock.calls[0][0])).toMatchObject({
    requestId,
    requestedTeamId: "7",
    userId: 42,
    connectionId: "12",
    statusCode: 403,
    finished: true,
  });
  expect(JSON.parse(outbound.mock.calls[0][0])).toMatchObject({ requestId, userId: 42, teamId: 7 });
  expect(JSON.stringify([http.mock.calls, outbound.mock.calls])).not.toContain("private-secret");
});

it("signals repeated blocks for one team and excludes private source data from AI tool logs", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  for (let i = 0; i < 4; i += 1) {
    logOutboundSecurityEvent({ teamId: 1234, reason: "metadata_endpoint" });
  }
  const alerts = warn.mock.calls.map(([line]) => JSON.parse(line)).filter((event) => event.event === "repeated_outbound_block");
  expect(alerts).toHaveLength(1);
  expect(alerts[0]).toMatchObject({ teamId: 1234, count: 3 });

  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  const { recordToolAccess } = require("../../modules/ai/orchestrator/toolAccessAudit");
  recordToolAccess({ name: "run_query", teamId: 4, userId: 2, args: { query: "private sql", connection_id: 11 },
    result: { rows: [{ value: "private value" }] }, outcome: "tool_returned" });
  expect(JSON.parse(info.mock.calls[0][0])).toMatchObject({ requested: { connectionId: 11 }, rowCount: 1 });
  expect(info.mock.calls[0][0]).not.toContain("private");
});

it.each([
  ["/team/:id", "/team/12", "requestedTeamId"],
  ["/project/:id", "/project/12", "projectId"],
])("records the resource on a direct read of %s", async (route, path, field) => {
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  const app = express();
  app.use(securityRequestAudit);
  app.get(route, (_req, res) => res.sendStatus(200));
  await request(app).get(path).expect(200);
  expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({ route, [field]: "12" });
});
