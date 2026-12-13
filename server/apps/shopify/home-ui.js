/* global document */

export function element(tag, content, attributes = {}) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  if (content != null) node.append(content);
  return node;
}

export function icon(type) {
  return element("s-icon", null, { type, "aria-hidden": "true" });
}

export function actions(...nodes) {
  const stack = element("div", null, { class: "actions" });
  stack.append(...nodes);
  return stack;
}

export function link(label, href) {
  const anchor = element("a", label, { href, target: "_blank", rel: "noopener noreferrer", class: "external" });
  anchor.append(icon("external"));
  return anchor;
}

export function row(parent, symbol, label, ...controls) {
  const line = element("div", null, { class: "item-row" });
  const name = element("div", null, { class: "item-name" });
  name.append(icon(symbol), element("span", label));
  line.append(name, ...controls);
  parent.append(line);
  return name;
}

export function section(parent, title, description) {
  const group = element("section", null, { class: "settings-group" });
  const heading = element("header", element("h2", title));
  if (description) heading.append(element("p", description));
  const content = element("div", null, { class: "surface" });
  group.append(heading, content);
  parent.append(group);
  return content;
}

export function brandPanel(parent, text) {
  const panel = element("div", null, { class: "brand-panel surface" });
  const logo = element("img", null, { src: "/apps/shopify/home-logo.png", alt: "Chartbrew", width: 176, height: 36 });
  const pattern = element("div", null, { class: "pixel-bars", "aria-hidden": "true" });
  for (const size of [2, 3, 2, 4, 6, 5, 3, 5, 7, 9, 6, 5, 8, 11, 9, 12]) {
    pattern.append(element("span", null, { style: `height: ${size * 12}px` }));
  }
  panel.append(logo, element("p", text), pattern);
  parent.append(panel);
  return panel;
}

export function about(page, store) {
  brandPanel(page, "Build dashboards in Chartbrew and share the reports your team needs in Shopify.");
  const resources = section(page, "Help and resources", "Find a guide or get help from the Chartbrew team.");
  for (const [symbol, title, href] of [
    ["book-open", "Documentation", "https://docs.chartbrew.com"],
    ["chat", "Contact support", "https://chartbrew.com/support"],
    ["globe", "Chartbrew website", "https://chartbrew.com"],
    ["lock", "Privacy policy", "https://chartbrew.com/legal/privacy-policy"],
  ]) {
    const resource = link(title, href);
    resource.prepend(icon(symbol));
    resources.append(resource);
  }
  const details = section(page, "Your store");
  row(details, "store", "Store", element("strong", store.name || store.domain));
  const role = store.canManageReports ? "Report manager" : "Viewer";
  row(details, "person", "Your access", element("strong", store.owner ? "Store owner" : role));
  if (store.connected && !store.instanceError) {
    row(details, "chart-vertical", "Shared reports", element("strong", String(store.reports.length)));
  }
}

export function setupPage(step, title, message) {
  const container = element("div", null, { class: "setup" });
  const steps = element("ol", null, { class: "setup-steps", "aria-label": "Store setup" });
  ["Get started", "Set up report", "Confirm"].forEach((label, index) => {
    const item = element("li");
    if (index === step) item.setAttribute("aria-current", "step");
    item.append(element("span", index < step ? icon("check") : String(index + 1)), label);
    steps.append(item);
  });
  const panel = element("div", null, { class: "setup-panel surface" });
  const body = element("div", null, { class: "setup-body" });
  body.append(element("img", null, { src: "/apps/shopify/home-logo.png", alt: "Chartbrew", width: 150, height: 31 }),
    element("h1", title), element("p", message));
  panel.append(body);
  container.append(steps, panel);
  return { container, panel, body };
}

export function sampleReport() {
  const preview = element("section", null, { class: "sample-report", "aria-label": "Sample report" });
  const heading = actions(element("s-badge", "Sample data"), element("span", "7 days"));
  const choices = actions();
  const plot = element("div", null, { class: "sample-plot", role: "img" });
  const totals = element("strong", null, { "aria-live": "polite" });
  const metrics = [
    { label: "Sales", values: [645, 880, 760, 1090, 985, 1430, 1280], format: new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }) },
    { label: "Orders", values: [14, 21, 18, 26, 17, 28, 33], format: new Intl.NumberFormat("en-US") },
  ];
  const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

  function show(metric) {
    const { values, format, label } = metric;
    for (const choice of choices.children) choice.setAttribute("aria-pressed", String(choice.textContent === label));
    totals.textContent = format.format(values.reduce((sum, value) => sum + value, 0));
    plot.setAttribute("aria-label", `${label}. ${values.map((value, i) => `${days[i]} ${format.format(value)}`).join(", ")}`);
    plot.replaceChildren();
    values.forEach((value, i) => {
      const column = element("div", null, { title: `${days[i]} · ${format.format(value)}` });
      column.append(element("span", null, { style: `height: ${Math.round(96 * value / Math.max(...values))}px` }), days[i]);
      plot.append(column);
    });
  }

  for (const metric of metrics) {
    const choice = element("button", metric.label, { type: "button" });
    choice.addEventListener("click", () => show(metric));
    choices.append(choice);
  }
  show(metrics[0]);
  preview.append(heading, choices, totals, plot);
  return preview;
}
