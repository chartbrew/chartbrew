import { generateKeyPairSync } from "node:crypto";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import jwt from "jsonwebtoken";

const require = createRequire(import.meta.url);
const protocols = require("../../modules/teamSso/protocols");
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const { privateKey: otherKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const issuer = "https://company.example";
const config = { protocol: "oidc", issuer, clientId: "chartbrew", secret: "local-test" };
const flow = { teamId: 5, verifier: "v".repeat(48), nonce: "fresh-nonce" };

function transport(key = privateKey) {
  return async (url) => {
    const path = new URL(url).pathname;
    if (path.includes(".well-known")) {
      return Response.json({
        issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/keys`, id_token_signing_alg_values_supported: ["RS256"],
      });
    }
    if (path === "/keys") return Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "one", alg: "RS256" }] });
    if (path === "/token") {
      const idToken = jwt.sign({ sub: "employee", nonce: flow.nonce }, key, {
        algorithm: "RS256", issuer, audience: config.clientId, expiresIn: "15m", keyid: "one",
      });
      return Response.json({ token_type: "Bearer", access_token: "unused", id_token: idToken });
    }
    throw new Error("Unexpected provider endpoint.");
  };
}

describe("OIDC sign-in", () => {
  it("uses PKCE and accepts a signed identity from the configured issuer", async () => {
    const redirect = new URL(await protocols.start(config, flow, "state", transport()));
    expect(redirect.searchParams.get("code_challenge_method")).toBe("S256");
    expect(redirect.searchParams.get("nonce")).toBe(flow.nonce);
    const result = await protocols.finish(config, flow, { originalUrl: "/callback?code=code&state=state" }, "state", transport());
    expect(result.subject).toBe("employee");
    expect(result.expires).toBeGreaterThan(Date.now());
  });

  it("rejects an identity signed by a different key", async () => {
    await expect(protocols.finish(config, flow, { originalUrl: "/callback?code=code&state=state" }, "state", transport(otherKey)))
      .rejects.toThrow("invalid response encountered");
  });
});
