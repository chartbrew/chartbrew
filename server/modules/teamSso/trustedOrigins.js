const fs = require("node:fs");
const path = require("node:path");

const file = path.join(__dirname, "../../config/sso-trusted-origins.json");

function allowPrivateProvider(issuer, endpoint) {
  try {
    const origins = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(origins) && origins.includes(new URL(issuer).origin) && origins.includes(new URL(endpoint).origin);
  } catch {
    return false;
  }
}

module.exports = allowPrivateProvider;
