import { beforeAll, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { createTestAppWithTeamRoutes } from "../helpers/testApp.js";
import { getModels } from "../helpers/dbHelpers.js";
import { testDbManager } from "../helpers/testDbManager.js";
import { generateTestToken } from "../helpers/authHelpers.js";
import { userFactory } from "../factories/userFactory.js";

const require = createRequire(import.meta.url);
let app;
let db;
let service;
let access;
let store;
const config = { protocol: "oidc", clientId: "client", secret: "test-secret", issuer: "https://login.example.test" };

async function fixture() {
  const team = await db.Team.create({ name: "Linden" });
  const owner = await db.User.create(userFactory.build());
  await db.TeamRole.create({ team_id: team.id, user_id: owner.id, role: "teamOwner" });
  const revision = randomUUID();
  const row = await db.TeamSso.create({ team_id: team.id, active: service.pack({ ...config, revision }), revision });
  return { team, owner, row, revision, auth: `Bearer ${generateTestToken({ id: owner.id })}` };
}

beforeAll(async () => {
  if (!testDbManager.getSequelize()) await testDbManager.start();
  app = await createTestAppWithTeamRoutes();
  require("../../api/TeamSsoRoute")(app);
  db = await getModels();
  service = require("../../modules/teamSso/service");
  access = require("../../modules/teamSso/access");
  store = require("../../modules/teamSso/transactions");
});

describe("team single sign-on", () => {
  it.each(["account version", "revoked token"])("stops live delivery after a change to the %s", async (reason) => {
    const { owner, team, revision } = await fixture();
    const role = await db.TeamRole.findOne({ where: { user_id: owner.id, team_id: team.id } });
    const token = access.scopedSession(owner, team.id, revision, undefined, role.id);
    const manager = require("../../modules/socketManager");
    const room = `team:${team.id}`;
    const handlers = new Map();
    const socket = {
      id: randomUUID(), rooms: new Set(), data: {}, emit: vi.fn(),
      on: (name, handler) => handlers.set(name, handler),
      join(name) { this.rooms.add(name); },
    };
    const events = new Map();
    const previous = manager.io;
    manager.io = {
      local: { in: () => ({ fetchSockets: async () => [socket] }) },
      on: (name, handler) => events.set(name, handler),
    };
    try {
      manager.setupConnectionHandling();
      events.get("connection")(socket);
      await handlers.get("authenticate")({ token, teamId: team.id });
      expect(socket.emit).toHaveBeenCalledWith("authenticated", { success: true });
      socket.emit.mockClear();
      await manager.emitAuthorized(room, "update", {});
      expect(socket.emit).toHaveBeenCalledOnce();
      if (reason === "account version") await owner.increment("sessionVersion");
      else await db.TokenBlacklist.create({ token });
      await manager.emitAuthorized(room, "update", {});
      await events.get("deliver-authorized")(room, "update", {}, team.id);
      expect(socket.emit).toHaveBeenCalledTimes(1);
    } finally {
      handlers.get("disconnect")?.();
      manager.io = previous;
    }
  });

  it("preserves DNS proof on repeat saves and replaces it when the domain changes", async () => {
    const { team, row, auth } = await fixture();
    const save = (domain) => request(app).post(`/sso/manage/${team.id}/domain`).set("Authorization", auth).send({ domain }).expect(204);
    await save("first.example");
    const { challenge } = await row.reload();
    await save("first.example");
    expect((await row.reload()).challenge).toBe(challenge);
    await row.update({ verified: true });
    await save(" FIRST.EXAMPLE ");
    expect(await row.reload()).toMatchObject({ challenge, verified: true });
    await save("second.example");
    expect(await row.reload()).toMatchObject({ domain: "second.example", verified: false });
    expect(row.challenge).not.toBe(challenge);
    await save("");
    expect(await row.reload()).toMatchObject({ domain: null, challenge: null, verified: false });
  });

  it.each([
    [{ ...config, issuer: "invalid URL" }, "Enter a valid HTTPS provider URL."],
    [{ ...config, secret: "" }, "Enter the OIDC client secret."],
    [{ ...config, clientId: "" }, "Enter the OIDC client ID."],
    [{ protocol: "saml", metadata: "<" }, "Enter valid SAML metadata XML from your identity provider."],
    [{
      protocol: "saml",
      metadata: '<EntityDescriptor xmlns="urn:oasis:names:tc:SAML:2.0:metadata" entityID="test"><IDPSSODescriptor><SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="https://id.example"/></IDPSSODescriptor></EntityDescriptor>',
    }, "Import metadata that includes a signing certificate."],
  ])("returns the provider setup error for an invalid draft", async (draft, message) => {
    const { team, auth } = await fixture();
    const res = await request(app).put(`/sso/manage/${team.id}/draft`).set("Authorization", auth).send(draft).expect(400);
    expect(res.body).toEqual({ error: message });
  });

  it("publishes a snapshot and returns only the approved public identity", async () => {
    const { team, auth } = await fixture();
    const path = `/sso/manage/${team.id}`;
    const { body } = await request(app).get(path).set("Authorization", auth).expect(200);
    expect(body.preview).toEqual({ name: "Linden", logo: null });
    await request(app).post(`${path}/publish`).set("Authorization", auth).send({ previewVersion: body.previewVersion }).expect(204);
    await team.update({ name: "New private name" });
    const context = await request(app).post("/sso/context").send({ team: team.id }).expect(200);
    expect(context.body).toEqual({ teamId: team.id, required: false, brand: body.preview });
    expect((await request(app).post("/sso/context").send({ invite: "expired" })).body).toBeNull();
  });

  it("requires a tested revision and checks eligibility on direct requests", async () => {
    const { team, auth, row } = await fixture();
    const path = `/sso/manage/${team.id}`;
    await request(app).put(`${path}/draft`).set("Authorization", auth).send(config).expect(204);
    await request(app).post(`${path}/activate`).set("Authorization", auth).expect(400);
    await row.reload();
    expect(row.draft).not.toContain(config.secret);
    const spy = vi.spyOn(access, "isEligible").mockResolvedValue(false);
    try {
      await request(app).put(`${path}/draft`).set("Authorization", auth).send(config).expect(403);
      await request(app).post(`${path}/activate`).set("Authorization", auth).expect(403);
      await request(app).post(`/sso/${team.id}/login`).send({}).expect(403);
    } finally {
      spy.mockRestore();
    }
  });

  it("links once after account proof and enforces team membership and revision", async () => {
    const { team, owner, row, auth, revision } = await fixture();
    const proof = store.random();
    async function ticket() {
      const id = store.random();
      await store.put(`result:${id}`, { teamId: team.id, revision, subject: "stable-id", browser: store.hash(proof), path: "/" });
      return id;
    }
    const first = await ticket();
    expect(await service.exchange({ proof, ticket: first })).toEqual({ link: true });
    const signed = await service.exchange({ proof, ticket: first, email: owner.email, password: "password123" });
    await expect(service.exchange({ proof, ticket: first })).rejects.toThrow("Start sign-in again.");
    const second = await service.exchange({ proof, ticket: await ticket() });
    expect(access.verifyScoped(second.token).ssoTeam).toBe(team.id);
    await row.update({ required: true });
    const path = `/team/${team.id}`;
    await request(app).get(path).set("Authorization", auth).expect(403);
    await request(app).get(path).set("Authorization", `Bearer ${signed.token}`).expect(200);
    await request(app).get(`/user/${owner.id}`).set("Authorization", `Bearer ${signed.token}`).expect(401);
    await request(app).get(`/team/${team.id + 1}`).set("Authorization", `Bearer ${signed.token}`).expect(403);
    const list = await request(app).get("/team").set("Authorization", auth);
    expect(list.body).toEqual([]);
    await row.update({ revision: randomUUID() });
    await request(app).get(path).set("Authorization", `Bearer ${signed.token}`).expect(403);
    await row.update({ revision });
    await db.TeamRole.destroy({ where: { team_id: team.id, user_id: owner.id } });
    await expect(service.exchange({ proof, ticket: await ticket() })).rejects.toThrow("You need a team invitation");
  });

  it("consumes each callback transaction once across concurrent requests", async () => {
    const ticket = await store.issue({ teamId: 5 });
    const results = await Promise.all([store.read(ticket), store.read(ticket)]);
    expect(results.filter(Boolean)).toEqual([{ teamId: 5 }]);
  });
});

it("tests a signed SAML draft through the browser callback before activation", async () => {
  const { inflateRawSync } = await import("node:zlib");
  const { samlIdentityProvider } = await import("../helpers/samlIdentityProvider.js");
  const { team, auth } = await fixture();
  const provider = samlIdentityProvider();
  const base = `/sso/manage/${team.id}`;
  const proof = store.random();
  await request(app).put(`${base}/draft`).set("Authorization", auth)
    .send({ protocol: "saml", metadata: provider.metadata }).expect(204);
  const prepare = await request(app).post(`${base}/test`).set("Authorization", auth).send({ browser: store.hash(proof) }).expect(200);
  const start = await request(app).get(new URL(prepare.body.url).pathname).expect(302);
  const location = new URL(start.headers.location);
  const authRequest = inflateRawSync(Buffer.from(location.searchParams.get("SAMLRequest"), "base64")).toString();
  const requestId = /\bID="([^"]+)"/.exec(authRequest)[1];
  const { callbackUrl, entityId } = require("../../modules/teamSso/protocols").endpoints(team.id);
  const fields = { RelayState: location.searchParams.get("RelayState"), SAMLResponse: provider.response(requestId, callbackUrl, entityId) };
  const callback = await request(app).post(new URL(callbackUrl).pathname)
    .set("Cookie", start.headers["set-cookie"][0].split(";")[0]).type("form").send(fields).expect(303);
  const ticket = new URLSearchParams(new URL(callback.headers.location).hash.slice(1)).get("sso");
  expect(ticket).toBeTruthy();
  const exchange = await request(app).post("/sso/exchange").send({ ticket, proof }).expect(200);
  expect(exchange.body).toEqual({ tested: true });
  await request(app).post(`${base}/activate`).set("Authorization", auth).expect(204);
  const retry = await request(app).post(new URL(callbackUrl).pathname)
    .set("Cookie", start.headers["set-cookie"][0].split(";")[0]).type("form").send(fields).expect(303);
  expect(retry.headers.location).toMatch(/#sso-error$/);
});

it("requires fresh owner credentials and consumes the recovery code", async () => {
  const { team, owner, row } = await fixture();
  const code = store.random();
  await row.update({ required: true, recovery: [store.hash(code)] });
  const url = `/sso/${team.id}/recover`;
  await request(app).post(url).send({ email: owner.email, password: "wrong", code }).expect(401);
  await request(app).post(url).send({ email: owner.email, password: "password123", code }).expect(204);
  await request(app).post(url).send({ email: owner.email, password: "password123", code }).expect(403);
  await row.reload();
  expect(row.required).toBe(false);
  expect(row.active).toBeNull();
});

it("discovers only one verified domain and stops after its proof is removed", async () => {
  const dns = require("node:dns/promises");
  const first = await fixture();
  const second = await fixture();
  const lookup = () => service.context({ domain: "LINDEN.EXAMPLE" });
  await first.row.update({ domain: "linden.example", challenge: "first", verified: true });
  await second.row.update({ domain: "linden.example", challenge: "second", verified: false });
  const records = vi.spyOn(dns, "resolveTxt").mockResolvedValue([["first"], ["second"]]);
  try {
    expect((await lookup()).teamId).toBe(first.team.id);
    await second.row.update({ verified: true });
    expect(await lookup()).toBeNull();
    records.mockResolvedValue([["second"]]);
    expect((await lookup()).teamId).toBe(second.team.id);
    expect((await first.row.reload()).verified).toBe(false);
    records.mockResolvedValue([]);
    expect(await lookup()).toBeNull();
  } finally {
    records.mockRestore();
  }
});

it("binds signup and team membership to one emailed invitation", async () => {
  const { team, auth, row } = await fixture();
  const mail = require("../../modules/mail");
  const recipient = "contractor@example.test";
  const send = vi.spyOn(mail, "sendInvite").mockResolvedValue({});
  try {
    const invite = await request(app).post(`/team/${team.id}/invite`).set("Authorization", auth)
      .send({ email: recipient, role: "projectViewer", projects: [] }).expect(200);
    expect(invite.body).toEqual({ sent: true });
    const { token } = send.mock.calls[0][0];
    await request(app).post("/user/invited").send({ email: "other@example.test", password: "password123", name: "Other", inviteToken: token }).expect(400);
    const { body: user } = await request(app).post("/user/invited")
      .send({ email: recipient, password: "password123", name: "Invited viewer", inviteToken: token }).expect(200);
    await row.update({ required: true });
    const join = await request(app).post(`/team/user/${user.id}`).set("Authorization", `Bearer ${user.token}`).send({ token }).expect(200);
    expect(join.body).toEqual({ id: team.id, requiresSso: true });
    expect(await service.context({ invite: token })).toBeNull();
    await request(app).post(`/team/user/${user.id}`).set("Authorization", `Bearer ${user.token}`).send({ token }).expect(400);
    await request(app).get(`/team/${team.id}`).set("Authorization", `Bearer ${user.token}`).expect(403);
  } finally {
    send.mockRestore();
  }
});
