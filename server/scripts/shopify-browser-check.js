const path = require("node:path");
const { chromium } = require("playwright");
const { buildTemplateLayouts } = require("../sources/shared/templates/chartTemplateLayout");
const storeReport = require("../sources/plugins/shopify/templates/store-report.json");
const { buildReport } = require("../sources/plugins/shopify/shopify.reports");
const { VisualizationEngine } = require("../visualization/VisualizationEngine");
const install = require("../sources/plugins/shopify/shopify.templates");

require("dotenv").config({ path: path.join(__dirname, "../../.env"), quiet: true });
const now = new Date("2026-12-08T17:00:00Z");
const shop = { id: "fixture-shop", currencyCode: "GBP", ianaTimezone: "America/New_York" };
const coverage = { start: "2026-10-01T00:00:00Z", end: now.toISOString() };

function sampleOrders() {
  const orders = [];
  for (let day = 1; day <= 60; day += 1) {
    const date = new Date(now.getTime() - day * 86400000).toISOString();
    const count = day > 7 ? 1 + day % 3 : 5 + day % 4;
    for (let i = 0; i < count; i += 1) {
      const id = orders.length + 1;
      orders.push({
        id: `gid://shopify/Order/${id}`, order: `#${1000 + id}`, createdAt: date, updatedAt: date,
        country: ["US", "GB", "FR", null][id % 4], channel: "Online Store",
        sales: [{ date, reason: "ORDER", action: "ORDER", type: "PRODUCT", currency: "GBP", amount: "47.50",
          tax: "0", discount: "0", product: ["Ceramic mug", "Coffee kit", "Canvas tote"][id % 3] }],
        cancelledAt: id % 16 === 0 ? date : null,
        openUnits: id % 9 === 0 ? 2 : 0, total: "47.50", currency: "GBP",
        refunds: id % 8 === 0 ? [{ id: `refund${id}`, status: "SUCCESS", processedAt: date, amount: "5.20", currency: "GBP" }] : [],
      });
    }
  }
  return orders;
}

const hostedConfig = (route) => route.fulfill({ json: { clientId: "a".repeat(32) } });

async function checkStoreConnection(page, client, connection) {
  const settings = new URL("/integrations", client).href;
  const connect = new URL("/integrations/shopify/connect", client).href;
  const credentials = page.getByLabel("App client secret");
  const domain = page.getByLabel("Store domain");
  const storeUrl = page.getByLabel("Shopify store URL");
  const settingsLink = page.getByRole("link", { name: "Open Shopify app settings" });
  const next = page.getByRole("button", { name: "Continue", exact: true });
  const changeStore = page.getByRole("button", { name: "Change store" });
  const connectionName = page.getByLabel("Connection name");
  const save = page.getByRole("button", { name: "Save connection" });
  const newApp = page.getByRole("radio", { name: "No, help me create one" });
  const existingApp = page.getByRole("radio", { name: "Yes, use an existing app" });
  let submitted;

  await page.route("**/apps/shopify/config", (route) => route.fulfill({ json: { clientId: null } }));
  await page.route("**/team/100/integration", (route) => route.fulfill({ json: [] }));
  await page.route("**/team/100/shopify/stores", (route) => route.fulfill({ json: { configured: true, stores: [] } }));
  await page.route("**/team/100/connections", (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: [] });
    submitted = route.request().postDataJSON();
    return route.fulfill({ json: connection });
  });
  await page.route("**/team/100/connections/101", (route) => {
    if (route.request().method() === "PUT") submitted = route.request().postDataJSON();
    return route.fulfill({ json: { ...connection, username: "fixture", host: "fixture.myshopify.com" } });
  });

  await page.goto(connect);
  await page.waitForURL(settings);
  await page.getByText("Slack", { exact: true }).waitFor();
  if (await page.getByText("Shopify", { exact: true }).count()) throw new Error("Managed Shopify must stay hidden.");

  await page.goto(new URL("/connections/new", client).href);
  await page.getByRole("button", { name: /^Shopify / }).click();
  await storeUrl.waitFor();
  if (await credentials.count() || await newApp.count() || await settingsLink.count()) {
    throw new Error("Enter the store URL before selecting an app.");
  }
  const guide = page.getByRole("link", { name: /How to connect Shopify/ });
  if (new URL(await guide.getAttribute("href")).pathname !== "/blog/how-to-connect-shopify-to-chartbrew") {
    throw new Error("Missing Shopify tutorial.");
  }
  await storeUrl.fill("fixture.myshopify.com.example.org");
  await next.click();
  await page.getByText(/Enter your Shopify admin URL/).waitFor();
  if (submitted || await settingsLink.count()) throw new Error("An invalid store was accepted.");
  await storeUrl.fill("https://admin.shopify.com/store/sample-shop/orders?view=all");
  await storeUrl.press("Enter");
  if (await settingsLink.getAttribute("href") !== "https://admin.shopify.com/store/sample-shop/settings/apps/development"
    || await credentials.count() || submitted) {
    throw new Error("Expected the store's app settings before entering credentials.");
  }
  await newApp.press("Space");
  await page.getByText("https://shopify.dev/apps/default-app-home").waitFor();
  await page.getByText("read_orders", { exact: true }).waitFor();
  await page.getByText("Install app", { exact: true }).waitFor();
  await credentials.waitFor();
  if (await connectionName.inputValue() !== "Sample Shop" || await credentials.getAttribute("type") !== "password"
    || await page.getByText("Connect in Shopify").count()
    || await page.getByRole("button", { name: /dashboard/i }).count()) {
    throw new Error("Expected only the store's own app credentials.");
  }
  await page.setViewportSize({ width: 390, height: 844 });
  if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) {
    throw new Error("Shopify connection exceeds mobile width.");
  }
  await page.setViewportSize({ width: 1050, height: 820 });
  await existingApp.press("Space");
  await page.getByText("Installs", { exact: true }).waitFor();
  if (await page.getByText(/Create app manually/).count()) throw new Error("Unexpected app creation steps.");
  await changeStore.click();
  await storeUrl.fill("https://Fixture.myshopify.com/");
  await next.click();
  if (await connectionName.inputValue() !== "Fixture"
    || await settingsLink.getAttribute("href") !== "https://admin.shopify.com/store/fixture/settings/apps/development") {
    throw new Error("Store name or link did not follow the corrected URL.");
  }
  await connectionName.fill("Weekly sales");
  await page.getByLabel("App client ID").fill("fixture");
  await credentials.fill("fixture-secret");
  await changeStore.click();
  await next.click();
  if (await connectionName.inputValue() !== "Weekly sales" || await credentials.inputValue() !== "fixture-secret") {
    throw new Error("Editing the store URL reset the connection details.");
  }
  await save.click();
  await page.getByRole("region", { name: "Add store charts" }).waitFor();
  if (submitted.host !== "fixture.myshopify.com" || submitted.name !== "Weekly sales" || submitted.username !== "fixture"
    || submitted.password !== "fixture-secret" || submitted.subType !== "shopify" || "projectId" in submitted) {
    throw new Error("Wrong Shopify connection details.");
  }

  await page.goto(new URL("/connections/101", client).href);
  await credentials.waitFor();
  if (await domain.isEditable() || await credentials.inputValue() || await newApp.count()) {
    throw new Error("Unexpected editable store, saved secret or setup prompt.");
  }
  await page.getByLabel("Connection name").fill("Renamed store");
  const updated = page.waitForResponse((response) => response.request().method() === "PUT");
  await save.click();
  await updated;
  if (submitted.name !== "Renamed store" || "password" in submitted) throw new Error("A rename must preserve the secret.");

  await page.route("**/apps/shopify/config", hostedConfig);
  await page.goto(new URL("/connections/new?type=shopify", client).href);
  await storeUrl.fill("fixture.myshopify.com");
  await next.click();
  await existingApp.press("Space");
  await credentials.waitFor();
  if (await page.getByRole("button", { name: /dashboard/i }).count() || await page.getByText("Connect in Shopify").count()) {
    throw new Error("The embedded app must not replace the Shopify connection.");
  }
  await page.goto(settings);
  await page.getByRole("button", { name: "Connect store" }).click();
  await page.getByRole("button", { name: "Connect in Shopify" }).waitFor();
  await page.getByText("Dashboard to show in Shopify", { exact: true }).waitFor();
  if (await credentials.count()) throw new Error("Managed setup must not ask for credentials.");
}

async function main() {
  const client = new URL(process.env.VITE_APP_CLIENT_HOST);
  const api = new URL(process.env.VITE_APP_API_HOST);
  if (![client, api].every((url) => ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))) {
    throw new Error("Use the local Chartbrew client and API.");
  }
  const orders = sampleOrders();
  function result(configuration) {
    const output = buildReport(orders, configuration, shop, coverage, now);
    output.metadata.storeDomain = "fixture.myshopify.com";
    return output;
  }
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 1050, height: 820 }, timezoneId: shop.ianaTimezone, reducedMotion: "reduce",
    });
    page.on("pageerror", (error) => process.stderr.write(`${error.message}\n`));
    const capture = async (name, target = page) => {
      if (process.argv.includes("--capture")) {
        await target.screenshot({ path: path.join(__dirname, "../../docs/specs/shopify-qa", `${name}-fixture.png`) });
      }
    };
    await page.route("**/src/main.jsx*", (route) => route.fulfill({
      contentType: "text/javascript", body: 'import "/tests/fixtures/shopify-report.jsx"',
    }));
    const actions = [];
    const connection = { id: 101, name: "Juniper Goods", type: "api", subType: "shopify" };
    const dataset = { id: 102, team_id: 100, name: "New dataset", draft: true, DataRequests: [], project_ids: [] };
    const request = { id: 103, dataset_id: 102, connection_id: 101, Connection: connection };
    let savedConfiguration;
    let rejectSave = false;
    let chartDatasetId;
    const recent = orders.slice(0, 5).map(({ id, order, createdAt, total, currency }) => ({
      id, order, createdAt, paymentStatus: "PENDING", total: Number(total), currency,
    }));
    // Keep this browser check independent of the local team's data.
    await page.route(`${api.origin}/team/**`, (route) => route.fulfill({ status: 404, json: {} }));
    await page.route("**/project/team/100", (route) => route.fulfill({ json: [{ id: 123, name: "Store dashboard" }] }));
    await page.route("**/team/100/datasets", (route) => route.fulfill({ json: dataset }));
    await page.route("**/team/100/datasets/102", (route) => {
      if (route.request().method() === "PUT") Object.assign(dataset, route.request().postDataJSON());
      return route.fulfill({ json: dataset });
    });
    await page.route("**/team/100/datasets/102/dataRequests", (route) => {
      if (route.request().method() === "POST") {
        dataset.DataRequests = [request];
        return route.fulfill({ json: request });
      }
      return route.fulfill({ json: dataset.DataRequests });
    });
    await page.route("**/team/100/datasets/102/dataRequests/103", (route) => {
      if (rejectSave) return route.fulfill({ status: 400, json: { error: "Fixture save failure" } });
      savedConfiguration = route.request().postDataJSON().configuration;
      request.configuration = savedConfiguration;
      return route.fulfill({ json: request });
    });
    await page.route("**/team/100/datasets/102/dataRequests/103/request", (route) => {
      const payload = savedConfiguration ? result(savedConfiguration) : { data: recent };
      const responseData = { ...payload, data: payload.data.slice(0, 20) };
      return route.fulfill({ json: { dataRequest: { dataRequest: request, responseData } } });
    });
    await page.route("**/team/100/connections/101/source-action", (route) => {
      actions.push(route.request().postDataJSON().action);
      return route.fulfill({ json: recent });
    });
    await page.route("**/project/123/chart", (route) => route.fulfill({ json: { id: 104, ChartDatasetConfigs: [] } }));
    await page.route("**/project/123/chart/104/chart-dataset-config", (route) => {
      chartDatasetId = route.request().postDataJSON().dataset_id;
      return route.fulfill({ json: { id: 105, configurationVersion: 1 } });
    });
    await page.route("**/project/123/chart/104/query?*", (route) => route.fulfill({ json: { id: 104 } }));
    await checkStoreConnection(page, client, connection);
    const creation = Promise.withResolvers();
    const dashboardLoad = Promise.withResolvers();
    const projectCharts = [];
    let createCount = 0;
    let documentLoads = 0;
    page.on("request", (request) => { if (request.resourceType() === "document") documentLoads += 1; });
    await page.route("**/team/100/members", (route) => route.fulfill({ json: [] }));
    await page.route("**/team/100/chart-templates", (route) => route.fulfill({ json: [storeReport] }));
    await page.route("**/project/123?view=configuration", async (route) => {
      if (projectCharts.length) await dashboardLoad.promise;
      await route.fulfill({ json: { id: 123, team_id: 100, name: "Store dashboard", Charts: projectCharts } });
    });
    await page.route("**/project/123/chart/batch", (route) => {
      const charts = route.request().postDataJSON().charts.map(({ chart_id: id }) => {
        const chart = projectCharts.find((item) => item.id === id);
        const source = storeReport.datasets.find(({ id }) => id === chart.cdc.datasetTemplateId);
        const { data } = result(source.dataRequest.configuration);
        const render = new VisualizationEngine({
          chart, datasets: [{ data, options: chart.ChartDatasetConfigs[0] }], timezone: shop.ianaTimezone,
        }).render();
        return { id, chart: { ...chart, render: { renderer: render.renderer, configuration: render.configuration } } };
      });
      return route.fulfill({ json: charts });
    });
    await page.route("**/chart-templates/shopify/store-report/create", async (route) => {
      createCount += 1;
      const { dashboard, chart_template_ids: ids, report_options: options } = route.request().postDataJSON();
      const selected = storeReport.charts.filter((chart) => ids.includes(chart.id));
      if (dashboard.project_id !== 123 || ids.join() !== storeReport.charts.filter((item) => item.defaultSelected !== false).map(({ id }) => id).join()) throw new Error("Wrong chart selection.");
      await creation.promise;
      const layouts = buildTemplateLayouts(selected);
      const template = await install({ connection, project: { id: 123 }, options, shop });
      projectCharts.push(...selected.map((item, index) => {
        const dataset = storeReport.datasets.find(({ id }) => id === item.cdc.datasetTemplateId);
        const cdc = template.chartDatasetConfig(item.cdc, dataset);
        return {
          ...item, ...item.chart, layout: layouts[item.id], id: 200 + index, project_id: 123,
          configurationVersion: 1, ChartDatasetConfigs: [{ ...cdc, id: 300 + index }],
        };
      }));
      await route.fulfill({ json: { project_id: 123, charts: projectCharts } });
    });
    await page.setViewportSize({ width: 1280, height: 1800 });
    await page.goto(new URL("/dashboard/123?tab=templates", client).href);
    await page.getByRole("button", { name: /Store report/ }).click();
    const setup = page.getByRole("region", { name: "Add store charts" });
    if (await setup.getByRole("group", { name: "KPIs" }).getByRole("checkbox").count() !== 5) {
      throw new Error("Store report must offer five selectable KPIs.");
    }
    const add = setup.getByRole("button", { name: "Add to dashboard" });
    await add.click();
    await setup.getByText("Adding charts…").waitFor();
    if (await setup.getByRole("checkbox", { disabled: true }).count() !== storeReport.charts.length) {
      throw new Error("Chart selection changed during creation.");
    }
    creation.resolve();
    await page.getByRole("status", { name: "Loading dashboard" }).waitFor();
    if (await page.getByRole("tab", { name: "Datasets" }).isVisible()) throw new Error("Dataset picker appeared during refresh.");
    dashboardLoad.resolve();
    async function checkWidget(item) {
      const widget = page.locator(`#dashboard-widget-${item.id}`);
      await widget.scrollIntoViewIfNeeded();
      const label = item.type === "kpi" ? item.ChartDatasetConfigs[0].legend : item.name;
      await widget.getByText(label, { exact: true }).first().waitFor();
      if (item.type === "table") await widget.getByText("GBP", { exact: true }).first().waitFor();
      else if (item.type === "kpi") {
        const lines = await widget.getByText(label, { exact: true }).first().evaluate((element) => {
          const range = document.createRange();
          range.selectNodeContents(element);
          return range.getClientRects().length;
        });
        if (lines !== 1) throw new Error(`KPI label wraps: ${label}`);
        const recent = orders.filter((order) => order.createdAt >= "2026-12-01");
        const values = {
          total_sales_kpi: `£${(recent.length * 47.5).toLocaleString("en-US")}`,
          average_order_value: "£47.5",
          orders_placed_total: recent.length,
          cancellations_total: recent.filter((order) => order.cancelledAt).length,
          open_fulfillment_total: orders.filter((order) => order.openUnits && !order.cancelledAt).length,
        };
        const template = storeReport.charts.find(({ name }) => name === item.name);
        await widget.getByText(String(values[template.id]), { exact: true }).waitFor();
      } else await widget.locator("canvas").first().waitFor();
    }
    for (const item of projectCharts) {
      await checkWidget(item); // oxlint-disable-line no-await-in-loop -- scroll one chart into view at a time
    }
    if (createCount !== 1 || documentLoads !== 1) throw new Error("Chart creation repeated or reloaded the document.");
    const widgetBounds = () => page.locator('[id^="dashboard-widget-"]').evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect().toJSON()));
    const [first, second, third, fourth, trend, breakdown] = await widgetBounds();
    if (first.y !== second.y || second.y !== third.y || first.right > second.x || second.right > third.x
      || third.y !== fourth.y || third.right > fourth.x || trend.y !== breakdown.y || trend.right > breakdown.x
      || trend.width < 1.8 * breakdown.width || first.height >= trend.height) {
      throw new Error("Expected four compact KPIs above the sales timeline and breakdown on desktop.");
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await capture("shopify-dashboard", page.locator(".layout.dashboard-tutorial"));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => {
      const boxes = Array.from(document.querySelectorAll('[id^="dashboard-widget-"]'), (node) => node.getBoundingClientRect());
      return boxes.every((box, index) => box.left >= 0 && box.right <= window.innerWidth
        && (index === 0 || box.top >= boxes[index - 1].bottom));
    }, null, { timeout: 5000 }).catch(async () => {
      throw new Error(`Unexpected phone widget positions: ${JSON.stringify(await widgetBounds())}`);
    });
    await page.setViewportSize({ width: 1050, height: 820 });
    await page.goto(new URL("/connections/101/templates?metric=cancellations", client).href);
    await setup.getByLabel("Dashboard", { exact: true }).first().waitFor({ state: "attached" });
    if (!await setup.getByRole("button", { name: "Add to dashboard" }).isDisabled()
      || !await setup.getByRole("checkbox", { name: "Daily cancellations" }).isChecked()) {
      throw new Error("Connection setup must keep the requested metric and require a destination.");
    }
    await setup.getByRole("button", { name: /Dashboard/i }).filter({ hasNotText: "Add to dashboard" }).click();
    await page.getByRole("option", { name: "Store dashboard" }).click();
    let selectedRequest;
    await page.route("**/chart-templates/shopify/store-report/create", (route) => {
      selectedRequest = route.request().postDataJSON();
      return route.fulfill({ status: 400, json: { error: "Fixture creation failure" } });
    });
    await add.click();
    await setup.getByRole("alert").waitFor();
    if (!await add.isEnabled() || selectedRequest.dashboard.project_id !== 123
      || selectedRequest.chart_template_ids.join() !== "cancellations" || selectedRequest.dataset_template_ids.join() !== "cancellations") {
      throw new Error("A failed create must keep the destination and the selected chart available for retry.");
    }
    await page.goto(new URL("/connections/101", client).href);
    await page.getByRole("button", { name: "Preview orders" }).click();
    const sample = page.getByRole("grid", { name: "Recent Shopify orders" });
    await sample.getByText(orders[2].order).waitFor();
    if (await sample.getByText(orders[3].order).count() || actions.join() !== "previewOrders"
      || await page.getByRole("region", { name: "Shopify dataset" }).count()) {
      throw new Error("The connection must show only the recent order sample.");
    }
    await page.getByRole("link", { name: "Explore orders" }).click();
    await page.waitForURL(new URL("/datasets/102?connection_id=101", client).href);
    const builder = page.getByRole("region", { name: "Shopify dataset" });
    await builder.getByRole("button", { name: "Run test" }).click();
    const table = builder.getByRole("grid", { name: "Dataset preview" });
    await table.getByText(orders[0].order, { exact: true }).waitFor();
    await builder.getByRole("button").filter({ hasText: "Latest 25 orders" }).click();
    await page.getByRole("option", { name: "Total sales", exact: true }).click();
    await builder.getByRole("button", { name: "Run test" }).click();
    await table.getByRole("columnheader", { name: "Total sales" }).waitFor();
    await table.getByText("GBP", { exact: true }).first().waitFor();
    await builder.getByRole("button").filter({ hasText: "Total sales" }).click();
    await page.getByRole("option", { name: "Orders by shipping country" }).click();
    await builder.getByRole("button", { name: "Run test" }).click();
    for (const country of ["GB", "FR", "US", "Unknown"]) {
      await table.getByText(country, { exact: true }).waitFor(); // oxlint-disable-line no-await-in-loop
    }
    await builder.getByRole("button").filter({ hasText: "Orders by shipping country" }).click();
    await page.getByRole("option", { name: "Orders placed" }).click();
    if (await table.count()) throw new Error("The preview still shows the previous configuration.");
    await builder.getByRole("button", { name: "Run test" }).click();
    await table.getByRole("columnheader", { name: "Date" }).waitFor();
    await table.getByRole("columnheader", { name: "Orders placed" }).waitFor();
    if (await builder.getByText("Add to dashboard", { exact: true }).count()) throw new Error("Unexpected dashboard action.");
    await capture("chartbrew-report");
    await page.setViewportSize({ width: 390, height: 844 });
    if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) throw new Error("Dataset exceeds mobile width.");
    await capture("chartbrew-mobile");

    await page.setViewportSize({ width: 1050, height: 820 });
    await builder.getByText("Include canceled orders", { exact: true }).click();
    rejectSave = true;
    await page.getByRole("button", { name: "Save dataset", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Save dataset" });
    const confirm = dialog.getByRole("button", { name: "Save dataset", exact: true });
    await Promise.all([
      page.waitForResponse((response) => response.url().endsWith("/dataRequests/103") && response.status() === 400),
      confirm.click(),
    ]);
    if (!dataset.draft || !await dialog.isVisible()) throw new Error("A failed request save must keep the draft open.");
    rejectSave = false;
    await confirm.click();
    const chartDialog = page.getByRole("dialog", { name: "Create a chart from this dataset" });
    await chartDialog.waitFor();
    if (dataset.draft || savedConfiguration?.metric !== "orders_placed") throw new Error("The saved dataset must match the preview.");
    if (savedConfiguration.filters.includeCanceled !== false) throw new Error("Save dataset lost an untested change.");
    await chartDialog.getByText("Search or select a dashboard", { exact: true }).click();
    await page.getByRole("option", { name: "Store dashboard" }).click();
    await chartDialog.getByRole("button", { name: "Create chart" }).click();
    await page.waitForURL(new URL("/dashboard/123/chart/104/edit", client).href);
    if (chartDatasetId !== dataset.id) throw new Error("The chart must use the saved dataset.");
    await page.goto(new URL("/datasets/102", client).href);
    await builder.getByRole("button").filter({ hasText: "Orders placed" }).waitFor();

    process.stdout.write("Shopify connection, template, preview, dataset, chart creation and mobile checks passed.\n");
    if (process.argv.includes("--connection-only")) return;

    await page.route("https://cdn.shopify.com/shopifycloud/app-bridge.js", (route) => route.fulfill({
      contentType: "text/javascript", body: 'window.shopify = { idToken: async () => "fixture-only" };',
    }));
    const sales = { id: 71, name: "Store sales", team_id: 100 };
    const shared = [];
    const candidate = { id: 72, name: "Shipping", team_id: 100 };
    const shareCode = "a".repeat(64);
    const chooseUrl = new URL("/integrations/shopify/link", client);
    chooseUrl.hash = new URLSearchParams({ shopifyLink: shareCode, shop: "fixture.myshopify.com", reportTeam: 100 });
    let approved = false;
    const appHome = new URL("/apps/shopify/home?shop=fixture.myshopify.com", api).href;
    async function reportOption(label) {
      await page.getByRole("button", { name: "Report options" }).click();
      await page.getByRole("menuitem", { name: label, exact: true }).click();
    }
    let connected = false;
    let selection;
    const extraReports = [];
    const createUrl = new URL("/connections/101/templates?team=100", client).href;
    const manageUrl = new URL("/integrations/shopify/101?team=100", client).href;
    const editUrl = (item) => new URL(`/dashboard/${item.id}?team=100`, client).href;
    const appState = (canManageReports) => ({
      available: canManageReports && approved && !shared.some((item) => item.id === candidate.id) ? [candidate, ...extraReports] : [],
      ...(canManageReports && connected && { createUrl, settingsUrl: manageUrl }),
      connected, selection, owner: canManageReports, canManageReports,
      name: "Juniper Goods", domain: "fixture.myshopify.com",
      reports: canManageReports ? shared.map((item) => ({ ...item, editUrl: editUrl(item) })) : shared,
    });
    await page.route("**/apps/shopify/reports", (route) => route.fulfill({ json: appState(true) }));
    await page.route("**/apps/shopify/reports/change", (route) => {
      const { projectId, action } = route.request().postDataJSON();
      if (action === "show") {
        if (!approved || projectId !== candidate.id) throw new Error("Report selection was not confirmed.");
        shared.push(candidate);
        return route.fulfill({ json: { saved: true } });
      }
      const index = shared.findIndex((item) => item.id === projectId);
      if (index < 0) throw new Error("Unknown report");
      const [item] = shared.splice(index, 1);
      if (action === "main") shared.unshift(item);
      return route.fulfill({ json: { saved: true } });
    });
    const reportData = (route) => {
      const { projectId, charts } = route.request().postDataJSON();
      const item = shared.find((report) => report.id === projectId);
      if (!item) return route.fulfill({ status: 404, json: { error: "Report removed." } });
      const widget = { id: 1000 + item.id, project_id: item.id, onReport: true, draft: false,
        type: "markdown", name: item.name, content: `Weekly notes for ${item.name}` };
      const sampleKpi = { ...projectCharts[0], id: 2000 + item.id, project_id: item.id, draft: false, onReport: true };
      if (charts) {
        const source = storeReport.datasets.find((entry) => entry.id === sampleKpi.cdc.datasetTemplateId);
        const { data } = result(source.dataRequest.configuration);
        const render = new VisualizationEngine({ chart: sampleKpi, datasets: [{ data, options: sampleKpi.ChartDatasetConfigs[0] }],
          timezone: shop.ianaTimezone }).render();
        sampleKpi.render = { renderer: render.renderer, configuration: render.configuration };
      }
      const data = charts
        ? charts.map(() => ({ id: sampleKpi.id, chart: sampleKpi }))
        : { ...item, Charts: [widget, sampleKpi], DashboardFilters: [], Team: {} };
      return route.fulfill({ json: data });
    };
    await page.route("**/apps/shopify/reports/view", reportData);
    await page.setViewportSize({ width: 1050, height: 820 });
    const connectUrl = new URL(chooseUrl);
    connectUrl.hash = new URLSearchParams({ shopifyLink: shareCode, shop: "fixture.myshopify.com" });
    await page.route("**/apps/shopify/link", (route) => route.fulfill({ json: { code: shareCode, url: connectUrl.href } }));
    await page.route("**/apps/shopify/link/confirm", (route) => {
      const { requestId, shareReport } = route.request().postDataJSON();
      if (requestId !== selection?.requestId || shareReport !== true) throw new Error("Expected the recovered selection.");
      sales.preparing = true;
      shared.push(sales);
      connected = true;
      selection = null;
      return route.fulfill({ json: { connected } });
    });
    await page.goto(appHome);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Orders", exact: true }).click();
    if (await page.locator(".sample-report strong").innerText() !== "157"
      || await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) {
      throw new Error("The sample report must work on a phone.");
    }
    await page.setViewportSize({ width: 1050, height: 820 });
    await page.getByText("Connect to Chartbrew", { exact: true }).click();
    const signup = new URL(await page.locator("s-button[href]").getAttribute("href"));
    const fragment = new URLSearchParams(signup.hash.slice(1));
    if (fragment.get("signup") !== "1" || fragment.get("shopifyLink") !== shareCode) {
      throw new Error("Registration must keep the Shopify setup link.");
    }
    const connectionPicker = await browser.newPage();
    await connectionPicker.route(`${api.origin}/**`, (route) => route.fulfill({ json: [] }));
    await connectionPicker.route("**/apps/shopify/config", hostedConfig);
    await connectionPicker.route("**/user/relog", (route) => route.fulfill({ status: 401, json: {} }));
    await connectionPicker.route("**/app/users", (route) => route.fulfill({ json: { areThereAnyUsers: true } }));
    await connectionPicker.route("**/sso/context", (route) => route.fulfill({ status: 204 }));
    await connectionPicker.route("**/user", (route) => route.fulfill({ json: {
      id: 1, name: "Alex", email: "alex@example.com", token: "fixture-only",
    } }));
    await connectionPicker.route("**/team", (route) => route.fulfill({ json: [
      { id: 100, name: "QA team", TeamRoles: [{ user_id: 1, role: "teamOwner" }] },
    ] }));
    await connectionPicker.route("**/project/team/100", (route) => route.fulfill({ json: [{ ...sales, public: false, Charts: [] }] }));
    await connectionPicker.route("**/team/100/shopify/link", (route) => {
      const { code, projectId, starter } = route.request().postDataJSON();
      if (projectId !== sales.id || code !== shareCode || !starter) throw new Error("Wrong selected dashboard.");
      selection = { requestId: "b".repeat(64), team: "QA team", dashboard: sales.name, starter };
      return route.fulfill({ json: { pending: true, returnUrl: appHome } });
    });
    const login = page.getByRole("link", { name: "Sign in to Chartbrew" });
    if (await login.getAttribute("href") !== connectUrl.href) throw new Error("Wrong sign-in link.");
    await connectionPicker.goto(signup.href);
    await connectionPicker.getByPlaceholder("Full name").fill("Alex");
    await connectionPicker.getByPlaceholder("Email address", { exact: true }).fill("alex@example.com");
    await connectionPicker.getByPlaceholder("Create a secure password").fill("ShopifyFixture!123");
    await connectionPicker.locator('button[type="submit"]').click();
    await connectionPicker.getByRole("button", { name: "Set up Shopify dashboard" }).click();
    await connectionPicker.waitForURL(appHome);

    await connectionPicker.route("**/user/relog", (route) => route.fulfill({ json: {
      id: 1, name: "Alex", email: "alex@example.com", token: "fixture-only",
    } }));
    await connectionPicker.route("**/team", (route) => route.fulfill({ status: 400, json: {} }));
    await connectionPicker.goto(createUrl);
    await connectionPicker.getByRole("button", { name: "Go to dashboard" }).waitFor();

    await connectionPicker.route("**/src/main.jsx*", (route) => route.fulfill({
      contentType: "text/javascript", body: 'import "/tests/fixtures/shopify-report.jsx"',
    }));
    await connectionPicker.route("**/project/team/100", (route) => route.fulfill({
      json: [{ ...sales, public: false, Charts: [{ id: 4 }] }],
    }));
    let proposed;
    await connectionPicker.route("**/team/100/shopify/link", (route) => {
      proposed = route.request().postDataJSON();
      return route.fulfill({ json: { pending: true, returnUrl: appHome } });
    });
    await connectionPicker.goto(connectUrl.href);
    await connectionPicker.getByRole("button", { name: "Create a Shopify dashboard" }).click();
    await connectionPicker.waitForURL(appHome);
    if (!proposed.starter || proposed.projectId !== null) throw new Error("The template must not change a populated dashboard.");
    await connectionPicker.goto(connectUrl.href);
    await connectionPicker.getByRole("button", { name: "Use an existing dashboard" }).click();
    await connectionPicker.getByRole("button", { name: "Use this dashboard" }).click();
    await connectionPicker.waitForURL(appHome);
    if (proposed.starter || proposed.projectId !== sales.id) throw new Error("The selected report must keep its charts.");
    await connectionPicker.close();
    await page.reload();
    await page.getByText(/Chartbrew will add sales/).waitFor();
    await page.getByText("Connect and show report", { exact: true }).click();
    await page.getByText("Your store is connected", { exact: true }).waitFor();
    delete sales.preparing;
    await page.getByText("Check again", { exact: true }).click();
    await page.frameLocator('iframe[title="Store sales"]').getByText("Weekly notes for Store sales").waitFor();
    const edit = page.getByRole("link", { name: "Edit dashboard" });
    if (await edit.getAttribute("href") !== editUrl(sales)) throw new Error("Missing dashboard shortcut.");
    shared.splice(0);
    await page.reload();
    const firstReport = page.locator("s-button").filter({ hasText: "Create your first report" });
    if (await firstReport.getAttribute("href") !== createUrl) throw new Error("Missing template shortcut in the empty state.");
    shared.push(sales);
    await page.reload();
    await edit.waitFor();
    await reportOption("About Chartbrew");
    await page.getByRole("link", { name: "Contact support" }).waitFor();
    await page.reload();
    await page.getByRole("link", { name: "Privacy policy" }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    if (!await page.getByRole("img", { name: "Chartbrew" }).evaluate((logo) => logo.naturalWidth > 0)
      || await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) {
      throw new Error("The mobile About page lost its logo or overflowed.");
    }
    await page.setViewportSize({ width: 1050, height: 820 });
    await page.getByText("Back to reports", { exact: true }).click();
    await page.getByRole("button", { name: "Manage reports" }).click();
    const settingsUrl = await page.getByRole("link", { name: "Manage connection" }).getAttribute("href");
    if (settingsUrl !== manageUrl || await page.locator("s-button[href]").getAttribute("href") !== createUrl) {
      throw new Error("Report shortcuts must target the connected team and store.");
    }
    const settingsPage = await browser.newPage();
    await settingsPage.route("**/apps/shopify/config", hostedConfig);
    await settingsPage.route("**/src/main.jsx*", (route) => route.fulfill({
      contentType: "text/javascript", body: 'import "/tests/fixtures/shopify-report.jsx"',
    }));
    await settingsPage.route("**/team/100/shopify/stores/101", (route) => {
      if (route.request().method() === "DELETE") {
        connected = false;
        approved = false;
        shared.splice(0);
        return route.fulfill({ json: { disconnected: true } });
      }
      if (route.request().method() === "PATCH") {
        const { projectId, allowed } = route.request().postDataJSON();
        if (projectId !== candidate.id) throw new Error("Wrong report permission.");
        approved = allowed;
        if (!allowed) shared.splice(shared.findIndex((item) => item.id === projectId), 1);
      }
      return route.fulfill({ json: { connected, domain: "fixture.myshopify.com", connectionId: 101, appUrl: appHome,
        reports: [sales, candidate].map((item) => ({ ...item, allowed: connected && (item === sales || approved),
          main: item.id === shared[0]?.id, shown: shared.some((report) => report.id === item.id) })) } });
    });
    await settingsPage.goto(settingsUrl);
    await settingsPage.getByRole("button", { name: /Add another report/ }).click();
    await settingsPage.getByRole("option", { name: candidate.name }).click();
    await settingsPage.getByRole("button", { name: "Add report" }).click();
    const approvedReports = settingsPage.getByRole("list", { name: "Approved reports (2)" });
    await approvedReports.getByText(sales.name, { exact: true }).waitFor();
    await approvedReports.getByText(candidate.name, { exact: true }).waitFor();
    await settingsPage.getByText("Available to store admins").waitFor();
    await page.getByText("Back to reports", { exact: true }).click();
    for (let i = 1; i <= 5; i += 1) extraReports.push({ id: 100 + i, name: `Regional sales ${i}` });
    await page.getByRole("button", { name: "Manage reports" }).click();
    const searchReports = page.getByLabel("Search available reports");
    await searchReports.fill("no results");
    await page.getByText("No matching reports. Try another name.").waitFor();
    await searchReports.fill("shipping");
    extraReports.length = 0;

    const shipping = page.locator(".item-row").filter({ hasText: candidate.name });
    async function changeVisibility(trigger, choice) {
      await shipping.getByRole("button", { name: trigger, exact: true }).click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      await page.locator("s-modal").evaluate((modal) => {
        window.reportDialogClosed = false;
        modal.addEventListener("afterhide", () => {
          window.reportDialogClosed = modal.isConnected;
        }, { once: true });
      });
      await page.getByRole("button", { name: choice, exact: true }).click();
      await page.waitForFunction(() => window.reportDialogClosed, null, { timeout: 3000 });
      await dialog.waitFor({ state: "hidden" });
    }

    await changeVisibility("Show report", "Show in Shopify");
    await changeVisibility("Hide", "Cancel");
    await changeVisibility("Hide", "Hide report");
    await changeVisibility("Show report", "Show in Shopify");
    await page.getByText("Set as default", { exact: true }).click();
    await page.getByText("Back to reports", { exact: true }).click();
    await page.getByRole("tab", { name: "Shipping" }).click();
    await page.frameLocator('iframe[title="Shipping"]').getByText("Weekly notes for Shipping").waitFor();

    if (await edit.getAttribute("href") !== editUrl(candidate)) throw new Error("Edit dashboard did not follow the report tab.");

    const staffPage = await browser.newPage(); // A new browser context has no Chartbrew session.
    const staffRequests = [];
    staffPage.on("pageerror", (error) => process.stderr.write(`Staff report error: ${error.message}\n`));
    staffPage.on("request", (request) => staffRequests.push(request.url()));
    await staffPage.route("https://cdn.shopify.com/shopifycloud/app-bridge.js", (route) => route.fulfill({
      contentType: "text/javascript", body: 'window.shopify = { idToken: async () => "fixture-staff" };',
    }));
    const pollFailures = [];
    let permission = "viewer";
    await staffPage.route("**/apps/shopify/report-managers", (route) => {
      if (route.request().postDataJSON().action !== "request") throw new Error("Unexpected staff action.");
      permission = "requested";
      return route.fulfill({ json: { requested: true } });
    });
    await page.route("**/apps/shopify/report-managers", (route) => {
      const { action } = route.request().postDataJSON();
      if (action === "approve") permission = "manager";
      if (action === "remove") permission = "viewer";
      const members = permission === "viewer" ? [] : [{ subject: "44", email: "manager@example.test", status: permission }];
      return route.fulfill({ json: members });
    });
    await page.route("**/apps/shopify/instance-settings", (route) => route.fulfill({ json: { mode: "managed", url: "", source: "managed" } }));
    await staffPage.route("**/apps/shopify/reports", (route) => {
      const failure = pollFailures.shift();
      if (failure) return route.fulfill({ ...failure, json: { error: "Try again." } });
      return route.fulfill({ json: { ...appState(permission === "manager"), owner: false, reportPermission: permission } });
    });
    await staffPage.route("**/apps/shopify/reports/view", (route) => {
      if (route.request().headers().authorization !== "Bearer fixture-staff") throw new Error("Expected Shopify staff session");
      return reportData(route);
    });
    await staffPage.setViewportSize({ width: 1600, height: 900 });
    await staffPage.clock.install();
    await staffPage.goto(appHome);
    const staffReport = (name) => staffPage.frameLocator(`iframe[title="${name}"]`);
    await staffReport("Shipping").getByText("Weekly notes for Shipping").waitFor();
    const loadedFonts = await staffReport("Shipping").locator("body").evaluate(async () => {
      const family = window.getComputedStyle(document.documentElement).getPropertyValue("--kpi-font-family");
      return (await document.fonts.load(`600 16px ${family}`)).length;
    });
    if (!loadedFonts) throw new Error("The embedded report could not load its KPI font.");
    await staffReport("Shipping").locator('[data-chart-id="2072"]').scrollIntoViewIfNeeded();
    await staffReport("Shipping").getByText(projectCharts[0].ChartDatasetConfigs[0].legend, { exact: true }).first().waitFor({ timeout: 12000 }).catch(async () => {
      throw new Error(`KPI did not render: ${await staffReport("Shipping").locator("body").innerText()} (${staffRequests.filter((url) => url.endsWith("/reports/view")).length} report requests)`);
    });
    if (await staffPage.getByText(/Manage reports|Manage connection|Edit dashboard|Create report/).count()) {
      throw new Error("Staff can manage reports.");
    }
    await staffPage.getByText("Request report management", { exact: true }).click();
    await staffPage.getByText("Waiting for store owner approval").waitFor();
    await reportOption("Settings");
    await page.getByText("manager@example.test").waitFor();
    if (await page.getByLabel("Data API key").isVisible()) throw new Error("Managed reporting shows an API key field.");
    await page.getByRole("button", { name: "Disconnect store" }).click();
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.getByText("Approve", { exact: true }).click();
    await staffPage.reload();
    await staffPage.getByRole("button", { name: "Manage reports" }).waitFor();
    if (await staffPage.getByText("Settings", { exact: true }).count()) throw new Error("Delegation granted owner settings.");
    await page.getByText("Remove access", { exact: true }).click();
    await staffPage.reload();
    await staffPage.getByText("Request report management", { exact: true }).waitFor();
    await page.getByText("Back to reports", { exact: true }).click();
    const visibleFrame = await staffPage.locator('iframe[title="Shipping"]').elementHandle();
    const frameBox = await visibleFrame.boundingBox();
    if (frameBox.width < 1500) throw new Error(`The report uses only ${frameBox.width}px of the 1600px app page.`);
    pollFailures.push({ status: 503 });
    await staffPage.clock.fastForward(60000);
    await staffPage.getByText("Could not check for report changes. Chartbrew will try again.").waitFor();
    candidate.name = "Shipping overview";
    pollFailures.push({ status: 401 }, { status: 401 });
    await staffPage.clock.fastForward(60000);
    await staffPage.locator('iframe[title="Shipping overview"]').waitFor();
    if (!await visibleFrame.evaluate((node) => node.isConnected)) throw new Error("The idle check replaced the open report.");
    candidate.name = "Shipping";
    const salesTab = staffPage.getByRole("tab", { name: sales.name });
    const firstTab = staffPage.getByRole("tab").first();
    if (await firstTab.innerText() !== "Shipping overview") throw new Error("Staff tabs do not follow the saved order.");
    await firstTab.press("ArrowRight");
    if (!await salesTab.evaluate((node) => node === document.activeElement)) throw new Error("Arrow key did not focus the next tab.");
    await salesTab.press("Enter");
    await staffReport("Store sales").getByText("Weekly notes for Store sales").waitFor();
    await staffPage.getByRole("tabpanel", { name: sales.name }).waitFor();
    await firstTab.click();
    await staffReport("Shipping overview").getByText("Weekly notes for Shipping").waitFor();
    await staffPage.reload();
    await staffReport("Shipping").getByText("Weekly notes for Shipping").waitFor();
    await settingsPage.reload();
    const mainReport = settingsPage.getByRole("listitem").filter({ hasText: "Shipping" });
    await mainReport.getByText("Main report in Shopify").waitFor();
    await mainReport.getByRole("button", { name: "Remove access" }).click();
    await settingsPage.getByRole("dialog").getByRole("button", { name: "Remove access" }).click();
    await mainReport.waitFor({ state: "detached" });
    await staffPage.clock.fastForward(60000);
    await staffReport("Store sales").getByText("Weekly notes for Store sales").waitFor();
    if (await staffPage.getByRole("tab").count() !== 1 || staffRequests.some((url) => /\/login|\/user\/relog/.test(url))) {
      throw new Error("Staff must see only the shared report without Chartbrew sign-in.");
    }
    const invalidSession = { status: 401, headers: { "X-Shopify-Retry-Invalid-Session-Request": "1" } };
    pollFailures.push(invalidSession, invalidSession);
    await staffPage.clock.fastForward(60000);
    await staffPage.getByText("Reopen reports", { exact: true }).waitFor();
    if (await staffPage.locator("iframe.shared-report").count()) throw new Error("Report stayed visible after session renewal failed.");
    await staffPage.getByText("Reopen reports", { exact: true }).click();
    await staffReport("Store sales").getByText("Weekly notes for Store sales").waitFor();
    pollFailures.push({ status: 403 });
    await staffPage.clock.fastForward(60000);
    await staffPage.getByText("Reopen reports", { exact: true }).waitFor();
    if (await staffPage.locator("iframe.shared-report").count()) throw new Error("Report stayed visible after access was denied.");
    await staffPage.close();
    if (await page.getByText("Store activity", { exact: true }).count()) throw new Error("Store activity still appears.");
    // Serve the built viewer on a second HTTPS origin, as on a self-hosted deployment.
    const appOrigin = "https://shopify-app.example.test";
    const remoteOrigin = "https://reports.example.test";
    async function serveLocalApp(route) {
      const url = new URL(route.request().url());
      await route.fulfill({ response: await route.fetch({ url: new URL(url.pathname + url.search, api).href }) });
    }
    await page.route(`${appOrigin}/apps/shopify/home**`, serveLocalApp);
    await page.route(`${appOrigin}/apps/shopify/viewer/**`, serveLocalApp);
    await page.route(`${remoteOrigin}/apps/shopify/viewer/**`, serveLocalApp);
    await page.goto(appHome.replace(api.origin, appOrigin));
    let instance = { mode: "managed", source: "managed", url: "" };
    await page.route("**/apps/shopify/instance-settings", (route) => {
      const body = route.request().postDataJSON();
      if (body.mode === "self-hosted") {
        if (body.key !== "fixture-only" || body.url !== "https://reports.example.test") throw new Error("Wrong instance settings.");
        instance = { mode: body.mode, source: "fixture-instance", url: body.url };
      } else if (body.mode === "managed") instance = { mode: "managed", source: "managed", url: "" };
      return route.fulfill({ json: instance });
    });
    let remoteShown = false;
    await page.route("**/apps/shopify/reports/change", (route) => {
      const body = route.request().postDataJSON();
      if (body.source !== instance.source || body.projectId !== candidate.id || body.action !== "show") throw new Error("Wrong instance for report selection.");
      remoteShown = true;
      return route.fulfill({ json: { saved: true } });
    });
    await page.route("**/apps/shopify/reports/view", (route) => {
      if (instance.mode === "managed") return reportData(route);
      if (route.request().postDataJSON().source !== instance.source || !remoteShown) throw new Error("Wrong report source.");
      return route.fulfill({ json: { ...candidate, DashboardFilters: [], Team: {}, Charts: [
        { id: 8001, project_id: candidate.id, onReport: true, draft: false, type: "markdown", name: "Shipping", content: "Self-hosted shipping report" },
      ] } });
    });
    await page.route("**/apps/shopify/reports", (route) => route.fulfill({ json: instance.mode === "managed" ? appState(true) : {
      ...appState(true), settingsUrl: null, createUrl: null, source: instance.source, instanceUrl: instance.url, reports: remoteShown ? [candidate] : [], available: remoteShown ? [] : [candidate],
    } }));
    await reportOption("Settings");
    await page.getByRole("radio", { name: "Self-hosted Chartbrew" }).click();
    await page.getByLabel("Chartbrew API URL").fill("https://reports.example.test");
    await page.getByLabel("Data API key").fill("fixture-only");
    await page.getByText("Save connection", { exact: true }).click();
    await page.getByText("No reports have been shared with this store.").waitFor();
    await page.getByRole("button", { name: "Manage reports" }).click();
    await page.getByRole("heading", { name: "Available to add" }).waitFor();
    await changeVisibility("Show report", "Show in Shopify");
    await shipping.getByRole("button", { name: "Hide", exact: true }).waitFor();
    await page.getByText("Back to reports", { exact: true }).click();
    await page.frameLocator('iframe[title="Shipping"]').getByText("Self-hosted shipping report").waitFor();
    await reportOption("Settings");
    if (await page.getByLabel("Data API key").inputValue()) throw new Error("The stored API key was returned to the form.");
    await page.getByRole("radio", { name: "Managed Chartbrew" }).click();
    await page.getByText("Save connection", { exact: true }).click();
    await page.getByRole("tab", { name: sales.name }).waitFor();
    await settingsPage.getByRole("button", { name: "Disconnect store" }).click();
    await settingsPage.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await settingsPage.getByRole("button", { name: "Disconnect store" }).click();
    await settingsPage.getByRole("dialog").getByRole("button", { name: "Disconnect store" }).click();
    await settingsPage.getByText("Disconnected from Shopify", { exact: true }).waitFor();
    await settingsPage.close();
    process.stdout.write("Shopify onboarding, team report permissions, store disconnect, template placement, connection preview, dataset rows, save and chart creation, mobile layout, admin report management, staff report switching without Chartbrew login and Shopify instance settings passed.\n");
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  process.stderr.write(error.message);
  process.exitCode = 1;
});
