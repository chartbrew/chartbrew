/* global document, window, fetch */
import { about, actions, brandPanel, element, icon, link, row, sampleReport, section, setupPage } from "./home-ui.js";

const report = document.getElementById("report");
const status = document.getElementById("status");
const appNav = document.querySelector("s-app-nav");
const page = document.querySelector("s-page");
const confirmation = element("s-modal", null, { id: "confirm-action", heading: "Confirm action", size: "small" });
document.body.append(confirmation);
const home = "/apps/shopify/home";
const params = new URLSearchParams(window.location.search);
const shop = params.get("shop");
let linkCode;
let store;
let busy = false;
let importCheck;

function button(label, action, variant = "secondary", attributes = {}) {
  const node = element("s-button", label, { variant, ...attributes });
  node.addEventListener("click", () => run(action, node));
  return node;
}

function pageUrl(path) {
  const search = new URLSearchParams({ shop });
  if (params.has("host")) search.set("host", params.get("host"));
  return `${home}${path}?${search}`;
}

function setPage(path, title) {
  window.clearInterval(importCheck);
  page.setAttribute("heading", title);
  page.setAttribute("inlineSize", path ? "base" : "large");
  document.title = `${title} · Chartbrew`;
  if (window.location.pathname !== home + path) {
    window.history.pushState(null, "", pageUrl(path));
    window.scrollTo(0, 0);
  }
  const menu = [element("s-link", "Reports", { href: pageUrl(""), rel: "home" })];
  if (reportList.connected && reportList.canManageReports && !reportList.instanceError) {
    menu.push(element("s-link", "Manage reports", { href: pageUrl("/manage") }));
  }
  if (reportList.owner) menu.push(element("s-link", "Settings", { href: pageUrl("/settings") }));
  menu.push(element("s-link", "About", { href: pageUrl("/about") }));
  appNav.replaceChildren(...menu);
}

function confirmAction(title, message, label, action, critical = false) {
  confirmation.setAttribute("heading", title);
  const cancel = element("s-button", "Cancel", { slot: "secondary-actions" });
  cancel.addEventListener("click", () => confirmation.hideOverlay());
  const submit = button(label, async () => {
    const closed = new Promise((resolve) => confirmation.addEventListener("afterhide", resolve, { once: true }));
    confirmation.hideOverlay();
    await closed;
    await action();
  }, "primary", { slot: "primary-action", tone: critical ? "critical" : "auto" });
  confirmation.replaceChildren(element("s-paragraph", message), cancel, submit);
  confirmation.showOverlay();
}

function notice(message, ...controls) {
  window.clearInterval(importCheck);
  const box = element("div", null, { class: "empty-state surface" });
  box.append(element("s-icon", null, { type: "alert-circle", size: "large" }), element("p", message), actions(...controls));
  report.replaceChildren(box);
}

async function api(path, body = {}) {
  const token = await window.shopify.idToken();
  const response = await fetch(`/apps/shopify/${path}`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw Object.assign(new Error(result?.error || "Reopen the app and try again."), {
      code: String(response.status),
      appBridgeRetry: response.headers.has("X-Shopify-Retry-Invalid-Session-Request"),
    });
  }
  return response.json();
}

async function run(action, trigger) {
  if (busy) return;
  busy = true;
  report.setAttribute("aria-busy", "true");
  if (trigger) trigger.loading = true;
  status.textContent = "";
  try {
    await action();
  } catch (error) {
    const message = error.code ? error.message : "Could not load Chartbrew. Try again.";
    notice(message, button("Return to reports", showHome));
  } finally {
    busy = false;
    report.setAttribute("aria-busy", "false");
    if (trigger) trigger.loading = false;
  }
}

function welcome() {
  if (!store.owner) {
    const container = element("div", null, { class: "setup" });
    const panel = brandPanel(container, "Ask your store owner to connect Chartbrew to see sales, orders and shipping reports here.");
    panel.append(button("About Chartbrew", showAbout));
    report.replaceChildren(container);
    return;
  }
  const { container, panel, body } = setupPage(0, `See how ${store.name} is doing`,
    "Connect your store to see sales, orders and shipping in Shopify. Start with the Shopify template or use a dashboard you already have.");
  panel.setAttribute("data-awaiting-connection", "");
  body.append(button("Connect to Chartbrew", begin, "primary"),
    element("p", store.canRegister === false
      ? "Sign in as a Chartbrew team admin to connect this store."
      : "You choose which reports your staff can see.", { class: "setup-hint" }));
  panel.append(sampleReport());
  container.append(actions(button("About Chartbrew", showAbout, "tertiary"), button("Settings", showSettings, "tertiary")));
  report.replaceChildren(container);
}

async function expiredLink() {
  linkCode = null;
  // The owner may have confirmed in the tab that returned from Chartbrew.
  const latest = await readReport("reports");
  if (latest.connected || latest.selection || latest.billingMessage) return renderHome(latest);
  notice("Your setup link expired. Get a new link and sign in with the same account.",
    button("Get a new link", begin, "primary"), button("Back", welcome));
}

async function review() {
  let result;
  try {
    result = await api("link/review", { code: linkCode });
  } catch (error) {
    if (error.code === "410") return expiredLink();
    throw error;
  }
  if (result.pending) {
    status.textContent = "Choose a dashboard in Chartbrew, then return here to review the connection.";
    return;
  }
  showSelection(result, { code: linkCode });
}

function showSelection(selection, reference) {
  linkCode = null;
  async function confirm(shareReport) {
    try {
      await api("link/confirm", { ...reference, shareReport });
    } catch (error) {
      if (error.code === "410") return expiredLink();
      if (error.code === "409") {
        notice(error.message, button("Choose another dashboard", begin, "primary"));
        return;
      }
      throw error;
    }
    await showHome();
    window.shopify.toast?.show(shareReport ? "Store connected and report shared" : "Store connected");
  }

  const { container, body } = setupPage(2, `Connect ${store.name}?`, selection.starter
    ? "Chartbrew will add sales, order and shipping charts to your dashboard."
    : "Chartbrew will use the dashboard you selected.");
  const details = element("div", null, { class: "setup-details" });
  row(details, "person", "Chartbrew team", element("strong", selection.team));
  row(details, "chart-vertical", "Dashboard", element("strong", selection.dashboard));
  body.append(details,
    element("p", "All staff with app access can see reports you show in Shopify. Select Connect only to keep this report in Chartbrew."),
    actions(button("Connect and show report", () => confirm(true), "primary"),
      button("Connect only", () => confirm(false)), button("Choose another dashboard", begin, "tertiary")));
  report.replaceChildren(container);
}

async function begin() {
  const result = await api("link");
  linkCode = result.code;
  const { container, body } = setupPage(1, "Continue in Chartbrew",
    "Choose your team and set up your dashboard. You’ll return to Shopify to confirm.");
  const signup = new URL(result.url);
  const fragment = new URLSearchParams(signup.hash.slice(1));
  fragment.set("signup", "1");
  signup.hash = fragment.toString();
  const account = actions();
  if (store.canRegister !== false) {
    account.append(element("s-button", "Create a Chartbrew account", {
      href: signup.href, target: "_blank", variant: "primary",
    }));
  }
  account.append(link("Sign in to Chartbrew", result.url));
  body.append(account, element("s-divider"),
    element("p", "Already chose a dashboard? Review the connection within 10 minutes."),
    actions(button("Review connection", review), button("Back", () => {
      linkCode = null;
      welcome();
    }, "tertiary")));
  report.replaceChildren(container);
}

function confirmDisconnect() {
  confirmAction("Disconnect this store?",
    "Chartbrew will stop reading this store and remove its imported orders and refunds. Your chart definitions will stay in Chartbrew.",
    "Disconnect store", async () => {
      await api("disconnect");
      await showHome();
    }, true);
}

let reportList;
let selectedReport;
let toolbar;
let panel;
let frame;
let checkingReports = false;

async function readReport(path, body) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await api(path, body); // oxlint-disable-line no-await-in-loop -- Retry only after Shopify rejects the session.
    } catch (error) {
      if (error.code !== "401") throw error;
      if (error.appBridgeRetry) break;
    }
  }
  await new Promise((resolve) => window.setTimeout(resolve, 5000));
  return api(path, body);
}

async function showHome() {
  renderHome(await readReport("reports"), selectedReport);
}

function renderHome(latest, preferredId) {
  const sameSource = reportList?.source === latest.source;
  if (!sameSource) selectedReport = null;
  reportList = latest;
  linkCode = null;
  setPage("", "Reports");
  if (latest.billingMessage || latest.instanceError) {
    const controls = [button("Try again", showHome)];
    if (latest.owner) controls.push(button("Settings", showSettings));
    controls.push(button("About Chartbrew", showAbout, "tertiary"));
    notice(latest.billingMessage || latest.instanceError, ...controls);
    return;
  }
  if (!latest.connected) {
    store = latest;
    if (store.selection) showSelection(store.selection, { requestId: store.selection.requestId });
    else welcome();
    return;
  }
  const selected = latest.reports.find((item) => sameSource && item.id === preferredId) || latest.reports[0];
  const focusedTab = document.activeElement?.closest('[role="tab"]')?.id;
  const nextToolbar = reportToolbar(selected);
  if (toolbar?.isConnected) {
    toolbar.replaceWith(nextToolbar);
  } else {
    panel = element("div", null, { id: "shared-report-panel" });
    report.replaceChildren(nextToolbar, panel);
  }
  toolbar = nextToolbar;
  showSharedReport(selected);
  if (focusedTab) {
    const tab = document.getElementById(focusedTab) || toolbar.querySelector('[aria-selected="true"]');
    tab?.focus();
  }
}

function reportToolbar(selected) {
  const { reports, canManageReports } = reportList;
  const bar = element("div", null, { class: "report-toolbar" });
  if (reports.length) {
    const tabs = element("div", null, { role: "tablist", "aria-label": "Shared reports", class: "report-tabs" });
    for (const item of reports) {
      const tab = element("button", null, {
        type: "button", role: "tab", id: `report-tab-${item.id}`, "aria-controls": "shared-report-panel",
      });
      tab.append(icon("chart-vertical"), element("span", item.name));
      tab.title = item.name;
      tab.addEventListener("click", () => showSharedReport(item));
      tabs.append(tab);
    }
    tabs.addEventListener("keydown", (event) => {
      const tab = event.target;
      const next = {
        ArrowLeft: tab.previousElementSibling || tabs.lastElementChild,
        ArrowRight: tab.nextElementSibling || tabs.firstElementChild,
        Home: tabs.firstElementChild,
        End: tabs.lastElementChild,
      }[event.key];
      if (next instanceof window.HTMLElement) {
        event.preventDefault();
        tab.tabIndex = -1;
        next.tabIndex = 0;
        next.focus();
      }
    });
    bar.append(tabs);
  }
  const controls = actions();
  if (selected?.editUrl) {
    const edit = link("Edit dashboard", selected.editUrl);
    edit.id = "edit-dashboard";
    controls.append(edit);
  }
  if (canManageReports) controls.append(button("Manage reports", manageReports, "secondary", { icon: "settings" }));
  if (reportList.reportPermission === "viewer") {
    controls.append(button("Request report management", async () => {
      await api("report-managers", { action: "request" });
      await showHome();
    }, "tertiary"));
  } else if (reportList.reportPermission === "requested") {
    controls.append(element("s-badge", "Waiting for store owner approval", { tone: "warning" }));
  }
  const menu = element("s-menu", null, { id: "report-actions", accessibilityLabel: "Report options" });
  if (reportList.createUrl) {
    menu.append(element("s-button", "Create report", { href: reportList.createUrl, target: "_blank", icon: "external" }));
    menu.append(element("s-button", "Manage connection", { href: reportList.settingsUrl, target: "_blank", icon: "external" }));
  }
  if (reports.length) menu.append(button("Reload report", async () => {
    const latest = await readReport("reports");
    frame = null;
    renderHome(latest, selectedReport);
  }, "secondary", { icon: "refresh" }));
  if (reportList.owner) menu.append(button("Settings", showSettings, "secondary", { icon: "settings" }));
  menu.append(button("About Chartbrew", showAbout, "secondary", { icon: "info" }));
  controls.append(element("s-button", null, {
    icon: "menu-horizontal", accessibilityLabel: "Report options", commandFor: menu.id,
  }), menu);
  bar.append(controls);
  return bar;
}

function showSharedReport(selected) {
  window.clearInterval(importCheck);
  if (!selected) {
    frame = null;
    selectedReport = null;
    panel.removeAttribute("role");
    panel.removeAttribute("aria-labelledby");
    const empty = element("div", null, { class: "empty-state surface" });
    empty.append(element("s-icon", null, { type: "chart-vertical", size: "large" }),
      element("h2", "No reports have been shared with this store."));
    if (reportList.createUrl && !reportList.available?.length) {
      empty.append(element("s-button", "Create your first report", {
        href: reportList.createUrl, target: "_blank", variant: "primary",
      }), link("Approve a report in Chartbrew", reportList.settingsUrl));
    } else {
      empty.append(element("p", reportList.canManageReports
        ? "Open Manage reports to choose which reports staff can see."
        : "Ask a report manager to share a report."));
    }
    panel.replaceChildren(empty);
    return;
  }
  const tabId = `report-tab-${selected.id}`;
  const edit = toolbar.querySelector("#edit-dashboard");
  if (edit) edit.href = selected.editUrl;
  for (const tab of toolbar.querySelectorAll('[role="tab"]')) {
    const active = tab.id === tabId;
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
  }
  panel.setAttribute("role", "tabpanel");
  panel.setAttribute("aria-labelledby", tabId);
  if (selected.preparing) {
    selectedReport = selected.id;
    frame = null;
    const waiting = element("div", null, { class: "empty-state surface", role: "status" });
    waiting.append(element("s-spinner", null, { accessibilityLabel: "Preparing report" }),
      element("h2", "Your store is connected"),
      element("p", "Chartbrew is importing your first orders. Your report will open here when it’s ready. You can also come back later."),
      actions(button("Check again", showHome),
        button("Open report now", () => showSharedReport({ ...selected, preparing: false }), "tertiary")));
    panel.replaceChildren(waiting);
    importCheck = window.setInterval(updateVisibleReports, 10000);
    return;
  }
  if (selected.id === selectedReport && frame?.isConnected) {
    frame.title = selected.name;
    return;
  }
  selectedReport = selected.id;
  const url = new URL(reportList.instanceUrl ? "/apps/shopify/viewer/instance" : "/apps/shopify/viewer/report", reportList.instanceUrl || window.location.origin);
  url.searchParams.set("shop", shop);
  if (reportList.instanceUrl) url.searchParams.set("parent", window.location.origin);
  url.hash = selected.id;
  frame = element("iframe", null, { src: url.href, title: selected.name, class: "shared-report" });
  if (reportList.instanceUrl) frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
  const loading = element("div", element("s-spinner", null, { accessibilityLabel: "Loading report" }), {
    class: "loading", role: "status",
  });
  frame.addEventListener("load", () => loading.remove(), { once: true });
  panel.replaceChildren(loading, frame);
}

window.readSharedReport = async (caller, charts) => {
  if (!frame?.isConnected || caller !== frame.contentWindow) throw new Error("Reopen the report in Shopify.");
  return readReport("reports/view", { projectId: selectedReport, source: reportList.source, charts });
};

window.addEventListener("message", async (event) => {
  const port = event.ports[0];
  if (!port || event.data?.type !== "chartbrew-report" || event.origin !== reportList?.instanceUrl
    || !frame?.isConnected || event.source !== frame.contentWindow) return;
  try {
    const data = await window.readSharedReport(event.source, event.data.charts);
    port.postMessage({ data });
  } catch (error) {
    port.postMessage({ error: error.message, code: error.code });
  } finally {
    port.close();
  }
});

async function updateVisibleReports() {
  const visibleToolbar = toolbar;
  if (busy || document.hidden || checkingReports || !visibleToolbar?.isConnected) return;
  checkingReports = true;
  try {
    const latest = await readReport("reports");
    if (busy || !visibleToolbar.isConnected) return;
    if (latest.temporary && (latest.billingMessage || latest.source === reportList.source) && frame?.isConnected) {
      status.textContent = "Could not check for report changes. Chartbrew will try again.";
      return;
    }
    status.textContent = "";
    if (JSON.stringify(latest) !== JSON.stringify(reportList)) {
      renderHome(latest, selectedReport);
    }
  } catch (error) {
    if (busy || !visibleToolbar.isConnected) return;
    if (["401", "402", "403", "404", "410"].includes(error.code)) {
      status.textContent = "";
      notice(error.message, button("Reopen reports", showHome));
    } else {
      status.textContent = "Could not check for report changes. Chartbrew will try again.";
    }
  } finally {
    checkingReports = false;
  }
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && linkCode) run(review);
  else if (!document.hidden && store?.owner && report.querySelector("[data-awaiting-connection]")) run(showHome);
  else updateVisibleReports();
});
window.setInterval(updateVisibleReports, 60000);

function adminPage(path, title, backLabel = "Back to reports", back = showHome) {
  linkCode = null;
  setPage(path, title);
  const content = element("div", null, { class: "admin-page" });
  const header = element("header", null, { class: "page-header" });
  header.append(button(backLabel, back, "tertiary", { icon: "arrow-left" }));
  if (window.self === window.top) header.append(element("h1", title));
  const identity = actions(icon("store"), element("span", reportList.name || shop));
  identity.classList.add("store");
  header.append(identity);
  content.append(header);
  report.replaceChildren(content);
  return content;
}

function showAbout() {
  about(adminPage("/about", "About Chartbrew"), { domain: shop, ...reportList });
}

async function manageReports(latest) {
  reportList = latest || await readReport("reports");
  if (!reportList.canManageReports || !reportList.connected || reportList.instanceError) return renderHome(reportList);
  const content = adminPage("/manage", "Manage reports");
  const { reports, available, settingsUrl, createUrl, source } = reportList;
  if (createUrl) {
    content.append(actions(element("s-button", "Create report", { href: createUrl, target: "_blank", variant: "primary" }),
      link("Manage connection", settingsUrl)));
  }

  async function change(action, item) {
    await api("reports/change", { action, projectId: item.id, source });
    await manageReports();
    window.shopify.toast?.show({ show: "Report shared", remove: "Report hidden", main: "Default report updated" }[action]);
  }

  function confirm(item, showing) {
    confirmAction(showing ? `Show ${item.name} in Shopify?` : `Hide ${item.name} from Shopify?`,
      showing ? "Staff with access to this app will be able to view this report." : "Staff will lose this tab. The report will remain in Chartbrew.",
      showing ? "Show in Shopify" : "Hide report", () => change(showing ? "show" : "remove", item), !showing);
  }

  function reportGroup(title, items, emptyText, shown) {
    const group = element("section", null, { class: "report-group" });
    const heading = actions(element("h2", title), element("s-badge", String(items.length)));
    const list = element("div", null, { class: "surface report-list" });
    group.append(heading, list);
    content.append(group);
    if (!items.length) {
      list.append(element("p", emptyText));
      return;
    }
    for (const [index, item] of items.entries()) {
      const controls = actions();
      const name = row(list, "chart-vertical", item.name, controls);
      if (shown) {
        if (index === 0) name.append(element("s-badge", "Default", { tone: "info" }));
        else controls.append(button("Set as default", () => change("main", item), "tertiary"));
        controls.append(button("Hide", () => confirm(item, false)));
      } else {
        controls.append(button("Show report", () => confirm(item, true), "secondary", { icon: "plus" }));
      }
    }
    if (items.length > 5) {
      const search = element("s-search-field", null, {
        label: shown ? "Search shared reports" : "Search available reports",
        labelAccessibilityVisibility: "exclusive", placeholder: "Search reports",
      });
      const results = Array.from(list.children);
      const empty = element("p", "No matching reports. Try another name.", { hidden: "" });
      search.addEventListener("input", () => {
        const query = search.value.trim().toLowerCase();
        results.forEach((line, index) => { line.hidden = !items[index].name.toLowerCase().includes(query); });
        empty.hidden = results.some((line) => !line.hidden);
      });
      group.insertBefore(search, list);
      list.append(empty);
    }
  }

  reportGroup("Shown in Shopify", reports, "No reports are shown yet.", true);
  reportGroup("Available to add", available, reports.length ? "All available reports are shown." : "No reports are available to add.", false);
}

function connectionForm(saved) {
  const form = element("form", null, { class: "instance-form" });
  const mode = element("s-choice-list", null, { name: "instance", label: "Chartbrew instance", labelAccessibilityVisibility: "exclusive" });
  for (const [value, label] of [["managed", "Managed Chartbrew"], ["self-hosted", "Self-hosted Chartbrew"]]) {
    mode.append(element("s-choice", label, { value, ...(saved.mode === value && { selected: "" }) }));
  }
  const fields = element("div", null, { class: "instance-fields" });
  const url = element("s-url-field", null, { label: "Chartbrew API URL", placeholder: "https://api.example.com", value: saved.url });
  const key = element("s-password-field", null, { label: "Data API key", autocomplete: "new-password" });
  fields.append(url, key, element("p", "Create a key in Chartbrew under Settings → Team → API keys. Give it read access to the dashboards and refresh access for date or variable filters."));
  const note = element("p");
  const feedback = element("s-banner", null, { tone: "critical", role: "alert", hidden: "" });
  const save = element("s-button", "Save connection", { variant: "primary", type: "submit" });
  const buttons = actions(save);
  buttons.classList.add("form-actions");

  function syncFields() {
    const remote = mode.values[0] === "self-hosted";
    fields.hidden = !remote;
    url.required = key.required = remote;
    const changed = mode.values[0] !== saved.mode || (remote && (url.value !== saved.url || key.value));
    save.disabled = !changed || (remote && (!url.value.trim() || !key.value.trim()));
    note.hidden = !changed;
    if (!remote) note.textContent = "Saving restores this store’s managed report selection.";
    else if (saved.url && saved.url === url.value.trim()) note.textContent = "Reports stay shared if the new key gives access to the same team and reports.";
    else note.textContent = "After saving, choose the reports to show in Manage reports.";
    feedback.hidden = true;
  }

  form.addEventListener("input", syncFields);
  mode.addEventListener("change", syncFields);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    run(async () => {
      const selected = mode.values[0];
      try {
        await api("instance-settings", {
          mode: selected, source: saved.source, ...(selected === "self-hosted" && { url: url.value.trim(), key: key.value.trim() }),
        });
      } catch (error) {
        feedback.textContent = error.code ? error.message : "Could not save the connection. Try again.";
        feedback.hidden = false;
        return;
      }
      key.value = "";
      selectedReport = null;
      await showHome();
      window.shopify.toast?.show("Connection saved");
    }, save);
  });
  form.append(mode, fields, note, feedback, buttons);
  syncFields();
  return form;
}

async function showSettings() {
  const [saved, members] = await Promise.all([api("instance-settings"), api("report-managers")]);
  const content = adminPage("/settings", "Settings");
  const connection = section(content, "Report source", "Choose where this store gets its reports. This does not change order imports.");
  connection.append(connectionForm(saved));
  const managers = section(content, "Report managers", "Managers can show or hide reports and choose which report opens first.");

  function loadManagers(list) {
    managers.replaceChildren();
    if (!list.length) managers.append(element("p", "No staff requests or report managers."));
    for (const member of list) {
      const pending = member.status === "requested";
      const update = async (action) => {
        loadManagers(await api("report-managers", { action, subject: member.subject }));
        const removed = pending ? "Request declined" : "Access removed";
        window.shopify.toast?.show(action === "approve" ? "Request approved" : removed);
      };
      const controls = actions();
      const name = row(managers, "person", member.email, controls);
      if (pending) {
        name.append(element("s-badge", "Requested", { tone: "warning" }));
        controls.append(button("Approve", () => update("approve"), "primary"));
      }
      controls.append(button(pending ? "Decline" : "Remove access", () => update("remove")));
    }
  }
  loadManagers(members);
  const privacy = section(content, "Customer privacy", "Review requests from Shopify and download the records for each customer.");
  row(privacy, "lock", "Customer data requests", button("View requests", showPrivacy));
  if (reportList.connected && !saved.url) {
    const disconnect = section(content, "Disconnect store", "Disconnecting removes imported orders and refunds from Chartbrew.");
    row(disconnect, "store", reportList.name || shop, button("Disconnect store", confirmDisconnect, "secondary", { tone: "critical" }));
  }
}

async function showPrivacy() {
  const requests = await api("privacy");
  const content = adminPage("/settings", "Customer data requests", "Back to settings", showSettings);
  const list = section(content, "Open requests");
  if (!requests.length) list.append(element("p", "There are no open data requests."));
  for (const request of requests) {
    const label = new Date(request.triggeredAt).toLocaleString();
    row(list, "clock", label, button("Review request", async () => {
      const result = await api("privacy", { deliveryId: request.deliveryId });
      const detail = adminPage("/settings", "Customer data request", "Back to requests", showPrivacy);
      const records = section(detail, "Customer records", label);
      const message = result.orders.length || result.refunds.length
        ? "Send these records to the verified requester. Mark the request complete after delivery."
        : "No matching records were found. Check any self-hosted imports before you reply to the requester.";
      const download = button("Download records", () => {
        const file = new Blob([JSON.stringify(result, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(file);
        element("a", null, { href: url, download: "shopify-data-request.json" }).click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }, "secondary", { icon: "download" });
      const complete = button("Mark delivered", async () => {
        await api("privacy", { deliveryId: request.deliveryId, completed: true });
        await showPrivacy();
      }, "primary");
      records.append(element("p", message), actions(download, complete));
    }));
  }
}

async function openPage() {
  const path = window.location.pathname;
  const latest = await readReport("reports");
  if (path !== window.location.pathname) return;
  if (latest.source !== reportList?.source) selectedReport = null;
  reportList = latest;
  if (path === `${home}/about`) return showAbout();
  if (path === `${home}/settings` && latest.owner) return showSettings();
  if (path === `${home}/manage` && latest.canManageReports) return manageReports(latest);
  return renderHome(latest, selectedReport);
}

window.addEventListener("popstate", () => run(openPage));
run(openPage);
