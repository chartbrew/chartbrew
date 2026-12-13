const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

require("dotenv").config({ path: path.join(__dirname, "../../.env"), quiet: true });

async function main() {
  const client = new URL(process.env.VITE_APP_CLIENT_HOST);
  const api = new URL(process.env.VITE_APP_API_HOST);
  if (![client, api].every((url) => ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) {
    throw new Error("Use a local Chartbrew client and API.");
  }

  const project = "/login?project=12&returnTo=%2Fdashboard%2F12";
  const provider = "/test-identity-provider";
  const cases = [
    { path: "/login", token: "valid", to: "/" },
    { path: project, token: "valid", to: "/dashboard/12" },
    { path: "/login?team=8", token: "valid", to: "/" },
    { path: project, token: "valid", required: true, verified: true, to: "/dashboard/12" },
    { path: project, token: "valid", required: true, verified: false, to: provider },
    { path: project, token: "expired", to: project },
    { path: "/login", to: "/login" },
    { path: "/login?inviteToken=sample", token: "valid", to: "/login?inviteToken=sample" },
  ];

  const browser = await chromium.launch();
  async function check({ path: entry, token, required = false, verified = false, to }) {
    const page = await browser.newPage();
    try {
      if (token) await page.context().addCookies([{ name: "brewToken", value: token, url: client.origin }]);
      let validated = false;
      await page.route(`${api.origin  }/**`, (route) => {
        const pathname = new URL(route.request().url()).pathname;
        if (pathname === "/user/relog") {
          validated = true;
          const valid = route.request().headers().authorization === "Bearer valid";
          return route.fulfill({ status: valid ? 200 : 401, json: valid ? { id: 1, token } : {} });
        }
        if (pathname === "/sso/context") return route.fulfill({ json: { teamId: 8, required } });
        if (pathname === "/sso/8/session") return route.fulfill({ json: { verified } });
        if (pathname === "/sso/8/login") return route.fulfill({ json: { url: new URL(provider, client).href } });
        if (pathname === "/app/users") return route.fulfill({ json: { areThereAnyUsers: true } });
        return route.fulfill({ json: [] });
      });
      await page.route(new URL(provider, client).href, (route) => route.fulfill({ body: "Organization sign-in" }));

      await page.goto(new URL(entry, client).href);
      if (to === entry) {
        await page.getByRole("heading", { name: "Welcome back" }).waitFor();
        await page.waitForLoadState("networkidle");
        assert.equal(page.url(), new URL(entry, client).href);
      } else {
        await page.waitForURL(new URL(to, client).href, { timeout: 15000 });
      }
      assert.equal(validated, Boolean(token) && !entry.includes("inviteToken"));
    } finally {
      await page.close();
    }
  }

  try {
    for (const scenario of cases) await check(scenario); // oxlint-disable-line no-await-in-loop
    process.stdout.write("All eight saved-session login scenarios passed.\n");
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  process.stderr.write(`${error.message  }\n`);
  process.exitCode = 1;
});
