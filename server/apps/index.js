const slack = require("./slack/api/SlackRoute");
const shopify = require("./shopify/routes");

module.exports = {
  slack,
  shopify,
};
