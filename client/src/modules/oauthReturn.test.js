import assert from "node:assert/strict";
import { test } from "node:test";
import { linkedTeamId, oauthReturnPath } from "./oauthReturn.js";

test("Slack linking survives login without accepting a redirect URL", () => {
  const token = "a".repeat(64);
  assert.equal(oauthReturnPath(`?slackLink=${token}`), `/integrations/slack/account?token=${token}`);
  for (const value of ["https://evil.example", "a".repeat(63), "../settings", ""]) {
    assert.equal(oauthReturnPath(`?slackLink=${encodeURIComponent(value)}`), "/");
  }
});

test("OAuth login returns only to a local consent request", () => {
  const id = "c3d6ac7e-2a64-4658-8559-264dcf5dd34a";
  assert.equal(oauthReturnPath(`?oauthRequest=${id}`), `/oauth/consent?request=${id}`);
  for (const search of [
    "",
    "?oauthRequest=https://evil.example",
    "?oauthRequest=//evil.example",
    "?returnUrl=https://evil.example",
  ]) {
    assert.equal(oauthReturnPath(search), "/");
  }
});

test("Preview login returns only to a numeric preview route", () => {
  assert.equal(oauthReturnPath("?preview=4800"), "/previews/4800");
  for (const id of ["0", "-1", "//evil.example", "4800/../../settings", "abc"]) {
    assert.equal(oauthReturnPath(`?preview=${encodeURIComponent(id)}`), "/");
  }
});

test("returns to the Shopify link or the selected dashboard templates after sign-in", () => {
  assert.equal(oauthReturnPath("?shopifyLink=1"), "/integrations/shopify/link");
  const settings = "/integrations/shopify/123?team=12";
  assert.equal(oauthReturnPath(new URLSearchParams({ returnTo: settings }).toString()), settings);
  assert.equal(oauthReturnPath("?returnTo=/integrations/shopify/1/../../settings"), "/");
  const path = "/connections/123/templates?team=1&dashboard=42";
  assert.equal(oauthReturnPath(new URLSearchParams({ returnTo: path }).toString()), path);
  assert.equal(oauthReturnPath("?returnTo=//unrelated.example/connections/123/templates"), "/");
});

test("Shopify shortcuts keep the selected team through sign-in", () => {
  for (const pathname of ["/dashboard/42", "/connections/123/templates", "/integrations/shopify/123"]) {
    const returnTo = pathname + "?team=12";
    const path = oauthReturnPath(new URLSearchParams({ returnTo }).toString());
    assert.equal(path, returnTo);
    assert.equal(linkedTeamId(new URL(path, "https://example.test")), "12");
    assert.equal(linkedTeamId({ pathname, search: "?team=0" }), null);
  }
  assert.equal(linkedTeamId({ pathname: "/start", search: "?team=12" }), null);
});
