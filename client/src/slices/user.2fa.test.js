import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import moment from "moment";
import * as toolkit from "@reduxjs/toolkit";

async function setup(response) {
  const calls = [];
  const cookies = [];
  const context = vm.createContext({
    Headers,
    fetch: async (url, options) => {
      calls.push({ url, options });
      return response;
    },
  });
  const modules = {
    "@reduxjs/toolkit": toolkit,
    "react-cookies": { default: { save: (...args) => cookies.push(args), remove: () => {} } },
    "moment": { default: moment },
    "../config/settings": { API_HOST: "http://localhost" },
    "../modules/auth": { getAuthToken: () => "", tokenKey: "session" },
  };
  const source = await readFile(new URL("./user.js", import.meta.url), "utf8");
  const mod = new vm.SourceTextModule(source, { context });
  await mod.link((name) => new vm.SyntheticModule(Object.keys(modules[name]), function() {
    Object.entries(modules[name]).forEach(([key, value]) => this.setExport(key, value));
  }, { context }));
  await mod.evaluate();
  const store = toolkit.configureStore({ reducer: mod.namespace.default });
  return { store, calls, cookies, ...mod.namespace };
}

test("two-factor login sends the password challenge and saves only the session", async () => {
  const { store, calls, cookies, validate2faLogin } = await setup(Response.json({ id: 7, token: "session-token" }));
  const result = await store.dispatch(validate2faLogin({ user_id: 7, method_id: "app", token: "123456", challenge: "password-proof" }));
  assert.equal(result.type, "user/validate2faLogin/fulfilled");
  assert.equal(calls[0].url, "http://localhost/user/7/2fa/app/login");
  assert.deepEqual(JSON.parse(calls[0].options.body), { token: "123456", challenge: "password-proof" });
  assert.equal(cookies[0][1], "session-token");
});

test("two-factor errors give a recovery action and do not save a session", async () => {
  const message = "Too many attempts. Wait one minute, then try again.";
  const { store, cookies, validate2faLogin } = await setup(new Response(message, { status: 429 }));
  const result = await store.dispatch(validate2faLogin({ user_id: 7, method_id: "app", token: "123456", challenge: "proof" }));
  assert.equal(result.error.message, message);
  assert.equal(cookies.length, 0);
});

test("unexpected server errors do not expose server details", async () => {
  const { store, validate2faLogin } = await setup(new Response("Internal server trace", { status: 500 }));
  const result = await store.dispatch(validate2faLogin({ user_id: 7, method_id: "app", token: "123456", challenge: "proof" }));
  assert.equal(result.error.message, "Could not check the code. Try again.");
});
