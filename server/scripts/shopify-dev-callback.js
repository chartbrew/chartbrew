const http = require("node:http");
const path = require("node:path");
require("dotenv").config({ path: path.join(__dirname, "../../.env"), quiet: true });

const upstream = new URL(process.env.VITE_APP_API_HOST);
if (upstream.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(upstream.hostname)) {
  throw new Error("Use a local Chartbrew API for this development callback.");
}

const allowed = new Map([
  ["GET", ["/apps/shopify/home", "/apps/shopify/home/manage", "/apps/shopify/home/settings", "/apps/shopify/home/about",
    "/apps/shopify/home.js", "/apps/shopify/home-ui.js", "/apps/shopify/home.css", "/apps/shopify/home-logo.png",
    "/apps/shopify/viewer/report"]],
  ["POST", ["/apps/shopify/webhooks", "/apps/shopify/report-managers", "/apps/shopify/instance-settings", "/apps/shopify/link",
    "/apps/shopify/reports", "/apps/shopify/reports/add", "/apps/shopify/reports/review",
    "/apps/shopify/reports/change", "/apps/shopify/reports/view", "/apps/shopify/disconnect", "/apps/shopify/privacy", "/apps/shopify/link/review", "/apps/shopify/link/confirm"]],
]);
const port = Number(process.argv[2] || 4127);
const app = http.createServer((req, res) => {
  const pathname = req.url.split("?")[0];
  const viewerAsset = req.method === "GET" && /^\/apps\/shopify\/viewer\/assets\/[\w.-]+$/.test(pathname);
  if (!viewerAsset && !allowed.get(req.method)?.includes(pathname)) {
    res.writeHead(404).end();
    return;
  }
  const headers = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (name === "authorization" || name === "content-type" || name.startsWith("x-shopify-")) headers[name] = value;
  }
  const forwarded = http.request({ hostname: upstream.hostname, port: upstream.port, method: req.method,
    path: req.url, headers, timeout: 60000 }, (response) => {
    res.writeHead(response.statusCode, response.headers);
    response.pipe(res);
  });
  forwarded.on("timeout", () => forwarded.destroy());
  forwarded.on("error", () => {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
  req.on("aborted", () => forwarded.destroy());
  req.pipe(forwarded);
});
app.listen(port, "127.0.0.1", () => console.info("Shopify callback listening on loopback port", port)); // oxlint-disable-line no-console
