const path = require("node:path");
const ai = require("./ai/shopify.ai");
const install = require("./shopify.templates");
const protocol = require("./shopify.protocol");

module.exports = {
  id: "shopify",
  dependsOn: ["api"],
  type: "api",
  subType: "shopify",
  name: "Shopify",
  category: "commerce",
  description: "Report on orders, refunds and fulfillment.",
  capabilities: {
    ai: {
      canGenerateDatasets: true,
      canGenerateQueries: false,
      hasSourceInstructions: true,
      hasTools: true,
    },
    actions: ["previewOrders", "previewReport"],
    connection: { supportsTest: true, supportsOAuth: true, authModes: ["client_credentials", "token_exchange"] },
    data: { supportsPagination: true },
    templates: { datasets: true, charts: true },
  },
  templates: { directory: path.join(__dirname, "templates"), chartTemplates: ["store-report"], install },
  backend: { ...protocol, ai, getDefaultDataRequest: () => ({ template: "shopify" }) },
};
