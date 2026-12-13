import logo from "./assets/shopify.svg";

export default {
  id: "shopify",
  dependsOn: ["api"],
  type: "api",
  subType: "shopify",
  name: "Shopify",
  description: "Track orders, refunds and fulfillment in your store.",
  category: "commerce",
  capabilities: { templates: { charts: true }, nextSteps: { chartTemplates: true } },
  templates: { chartTemplates: ["store-report"] },
  assets: { lightLogo: logo, darkLogo: logo },
  defaults: { dataRequest: { template: "shopify" } },
};
