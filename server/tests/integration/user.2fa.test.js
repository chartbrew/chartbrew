import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import request from "supertest";
import bcrypt from "bcrypt";
import { TOTP } from "otpauth";
import jwt from "jsonwebtoken";

import { createTestAppWithUserRoutes } from "../helpers/testApp.js";
import { getModels } from "../helpers/dbHelpers.js";
import { testDbManager } from "../helpers/testDbManager.js";

const require = createRequire(import.meta.url);

describe("User 2FA API", () => {
  let app;
  let models;

  beforeAll(async () => {
    if (!testDbManager.getSequelize()) await testDbManager.start();
    models = await getModels();
  });

  beforeEach(async () => {
    app = await createTestAppWithUserRoutes();
  });

  async function fixture() {
    const password = "password123";
    const user = await models.User.create({
      name: "2FA User",
      email: "twofa.user@example.com",
      password: await bcrypt.hash(password, 4),
      active: true,
    });
    const totp = new TOTP();
    const method = await models.User2fa.create({
      user_id: user.id,
      method: "app",
      secret: totp.secret.base32,
      isEnabled: true,
    });
    const login = async () => (await request(app).post("/user/login")
      .send({ email: user.email, password }).expect(200)).body;
    const path = `/user/${user.id}/2fa/${method.id}/login`;
    return { user, method, totp, login, path, password };
  }

  it("requires a short-lived password challenge and rejects it as a session", async () => {
    const { user, method, login } = await fixture();
    const result = await login();
    expect(result).toEqual({
      user_id: user.id, method_id: method.id, method: "app", challenge: expect.any(String),
    });
    const claims = jwt.verify(result.challenge, require("../../settings").encryptionKey, {
      algorithms: ["HS256"], audience: "two-factor-login",
    });
    expect(claims.exp - claims.iat).toBe(300);
    await request(app).get(`/user/${user.id}`).set("Authorization", `Bearer ${result.challenge}`).expect(401);
    await request(app).get("/user").set("Authorization", `Bearer ${result.challenge}`).expect(401);
    await expect(require("../../modules/socketManager").authenticateToken(result.challenge)).rejects.toThrow("invalid signature");
  });

  it("accepts the second factor once and updates the last login", async () => {
    const { user, totp, login, path } = await fixture();
    const { challenge } = await login();
    const body = { challenge, token: totp.generate() };
    const response = await request(app).post(path).send(body).expect(200);
    expect(response.body).toMatchObject({ id: user.id, email: user.email, token: expect.any(String) });
    expect(response.body).not.toHaveProperty("twoFactorChallenge");
    expect((await user.reload()).lastLogin).toBeTruthy();
    expect(user.twoFactorChallenge).toBeNull();
    await request(app).post(path).send(body).expect(401);
  });

  it("rejects a correct code without the password challenge", async () => {
    const { method, totp, path } = await fixture();
    const response = await request(app).post(path).send({ method_id: method.id, token: totp.generate() }).expect(401);
    expect(response.text).toBe("Sign-in expired. Sign in again.");
  });

  it("uses the method from the path and rejects missing or disabled methods", async () => {
    const { user, method, totp, login, path } = await fixture();
    const { challenge } = await login();
    const body = { challenge, method_id: method.id, token: totp.generate() };
    await request(app).post(`/user/${user.id}/2fa/missing/login`).send(body).expect(401);
    await method.update({ isEnabled: false });
    await request(app).post(path).send(body).expect(401);
    await method.destroy();
    const response = await request(app).post(path).send(body).expect(401);
    expect(response.text).toBe("The code is incorrect. Try again.");
  });

  it("rejects an expired challenge and a challenge for another account", async () => {
    const { user, totp, login, path } = await fixture();
    const { challenge } = await login();
    const claims = jwt.decode(challenge);
    const expired = jwt.sign({ ...claims, exp: claims.iat - 1 }, require("../../settings").encryptionKey);
    await request(app).post(path).send({ challenge: expired, token: totp.generate() }).expect(401);
    await request(app).post(path.replace(`/user/${user.id}/`, `/user/${user.id + 1}/`))
      .send({ challenge, token: totp.generate() }).expect(401);
    expect((await user.reload()).twoFactorAttempts).toBe(0);
  });

  it("returns 401 for an incorrect code and saves the failed attempt", async () => {
    const { user, login, path } = await fixture();
    const { challenge } = await login();
    const result = await request(app).post(path).send({ challenge, token: "incorrect" }).expect(401);
    expect(result.text).toBe("The code is incorrect. Try again.");
    expect((await user.reload()).twoFactorAttempts).toBe(1);
  });

  it.each(["invalid JSON", "{}", "[42]"])("counts a failed attempt when backup codes are unreadable (%s)", async (backup) => {
    const { user, method, totp, login, path } = await fixture();
    await method.update({ backup });
    const { challenge } = await login();
    await user.update({ twoFactorAttempts: 4, twoFactorAttemptWindow: new Date() });

    await request(app).post(path).send({ challenge, token: "incorrect" })
      .expect(401, "The code is incorrect. Try again.");
    expect((await user.reload()).twoFactorAttempts).toBe(5);
    await request(app).post(path).send({ challenge, token: totp.generate() }).expect(429);
    expect((await method.reload()).backup).toBe(backup);

    await user.update({ twoFactorAttemptWindow: new Date(Date.now() - 61000) });
    await request(app).post(path).send({ challenge, token: totp.generate() }).expect(200);
  });

  it("limits the account across new password challenges and changed forwarded IPs", async () => {
    const { user, login, path } = await fixture();
    const statuses = [];
    for (let i = 0; i < 8; i++) {
      app = await createTestAppWithUserRoutes();
      const { challenge } = await login();
      const response = await request(app).post(path).set("X-Forwarded-For", `203.0.113.${i + 1}`)
        .send({ challenge, token: "incorrect" });
      statuses.push(response.status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429, 429, 429]);
    expect((await user.reload()).twoFactorAttempts).toBe(5);
  });

  it("keeps the same limit for concurrent requests", async () => {
    const { user, login, path } = await fixture();
    const { challenge } = await login();
    const responses = await Promise.all(Array.from({ length: 8 }, (_, i) => (
      request(app).post(path).set("X-Forwarded-For", `203.0.113.${i + 1}`)
        .send({ challenge, token: "incorrect" })
    )));
    expect(responses.filter((response) => response.status === 401)).toHaveLength(5);
    expect(responses.filter((response) => response.status === 429)).toHaveLength(3);
    expect((await user.reload()).twoFactorAttempts).toBe(5);
  });

  it("permits another attempt after the account window ends", async () => {
    const { user, totp, login, path } = await fixture();
    const { challenge } = await login();
    await user.update({ twoFactorAttempts: 5, twoFactorAttemptWindow: new Date() });
    await request(app).post(path).send({ challenge, token: totp.generate() }).expect(429);
    await user.update({ twoFactorAttemptWindow: new Date(Date.now() - 61000) });
    await request(app).post(path).send({ challenge, token: totp.generate() }).expect(200);
    expect((await user.reload()).twoFactorAttempts).toBe(0);
  });

  it("rejects an old challenge after a new login or session revocation", async () => {
    const { user, totp, login, path } = await fixture();
    const first = await login();
    const second = await login();
    await request(app).post(path).send({ challenge: first.challenge, token: totp.generate() }).expect(401);
    await user.increment("sessionVersion");
    const response = await request(app).post(path).send({ challenge: second.challenge, token: totp.generate() }).expect(401);
    expect(response.text).toBe("Sign-in expired. Sign in again.");
  });

  it("consumes a backup code and its challenge only once under concurrent use", async () => {
    const { method, login, path } = await fixture();
    await method.update({ backup: JSON.stringify(["backup01", "backup02"]) });
    const { challenge } = await login();
    const responses = await Promise.all([1, 2].map((i) => (
      request(app).post(path).set("X-Forwarded-For", `203.0.113.${i}`)
        .send({ challenge, token: "backup01" })
    )));
    expect(responses.map((response) => response.status).sort()).toEqual([200, 401]);
    expect(JSON.parse((await method.reload()).backup)).toEqual(["backup02"]);
    const next = await login();
    await request(app).post(path).send({ challenge: next.challenge, token: "backup01" }).expect(401);
    await request(app).post(path).send({ challenge: next.challenge, token: "backup02" }).expect(200);
  });

  it("uses the same challenge and account limit for SSO account verification", async () => {
    const { user, totp, password } = await fixture();
    const service = require("../../modules/teamSso/service");
    const body = { email: user.email, password, otp: totp.generate() };
    await expect(service.freshAccount(body)).resolves.toMatchObject({ id: user.id });
    await expect(service.freshAccount({ ...body, otp: "incorrect" })).rejects.toMatchObject({
      status: 401, message: "Check your email, password, and two-factor code.",
    });
    await user.update({ twoFactorAttempts: 5, twoFactorAttemptWindow: new Date() });
    await expect(service.freshAccount(body)).rejects.toMatchObject({
      status: 429, message: "Too many attempts. Wait one minute, then try again.",
    });
  });
});
