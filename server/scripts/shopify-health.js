const path = require("node:path");
const { Op } = require("sequelize");
require("dotenv").config({ path: path.join(__dirname, "../../.env"), quiet: true });
const db = require("../models/models");

async function main() {
  const now = Date.now();
  const states = await db.ShopifySync.findAll({ where: { disabled: false }, attributes: [
    "connectionId", "coverage", "pendingRevision", "leaseUntil",
  ], raw: true });
  const imports = states.map((state) => {
    const coverage = typeof state.coverage === "string" ? JSON.parse(state.coverage) : state.coverage;
    return { connectionId: state.connectionId, coverageStart: coverage?.start, lastSuccess: coverage?.end,
      lagMinutes: coverage?.end ? Math.floor((now - Date.parse(coverage.end)) / 60000) : null,
      importing: Boolean(state.pendingRevision), leaseExpired: Boolean(state.leaseUntil && new Date(state.leaseUntil).getTime() < now) };
  });
  const waiting = { status: ["pending", "invalidate", "awaiting_owner"] };
  const oldest = await db.ShopifyReceipt.min("createdAt", { where: waiting });
  const privacy = { ...waiting, topic: ["customers/data_request", "customers/redact", "shop/redact"] };
  const privacyDue = await db.ShopifyReceipt.count({ where: { ...privacy, createdAt: { [Op.lt]: new Date(now - 25 * 86400000) } } });
  const oldestReceipt = oldest ? new Date(oldest).toISOString() : null;
  process.stdout.write(JSON.stringify({ imports, oldestReceipt, privacyDue }, null, 2));
  if (privacyDue || imports.some((row) => row.leaseExpired || row.lagMinutes > 30)) process.exitCode = 2;
}

main().catch(() => {
  process.stderr.write("Could not read Shopify worker status. Check the database connection.\n");
  process.exitCode = 1;
}).finally(() => db.sequelize.close());
