const path = require("node:path");
require("dotenv").config({ path: path.join(__dirname, "../../.env"), quiet: true });
const db = require("../models/models");
const { run } = require("../apps/shopify/queue");
const { getSourceById } = require("../sources");
const { assertSourceServerEnabled } = require("../sources/sourceAvailability");
const { setTimeout: delay } = require("node:timers/promises");
const { reports, sync } = require("../sources/plugins/shopify/shopify.sync");

const { Queue, QueueEvents, Worker } = require("bullmq");
const { getQueueOptions } = require("../redisConnection");
const { randomUUID } = require("node:crypto");

async function bulkRefresh(connection) {
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    const result = await sync(connection, { repair: true, useBulk: true }); // oxlint-disable-line no-await-in-loop
    if (result.coverage) return result;
    await delay(2000); // oxlint-disable-line no-await-in-loop
  }
  throw new Error("The Shopify import is still running. The worker will check it again.");
}

async function scheduledRefresh(connectionId) {
  const name = `shopifyQA-${randomUUID()}`;
  const options = getQueueOptions();
  const queue = new Queue(name, options);
  const events = new QueueEvents(name, { connection: options.connection });
  const worker = new Worker(name, (job) => run(job, queue), { connection: options.connection });
  try {
    await events.waitUntilReady();
    const job = await queue.upsertJobScheduler("qa", { every: 1000, limit: 1 }, {
      name: "refresh", data: { id: connectionId }, opts: { removeOnComplete: true, removeOnFail: true },
    });
    const result = await job.waitUntilFinished(events, 120000);
    if (!result?.coverage) throw new Error("Another refresh is running. Retry the scheduled test.");
    return { completed: true, coverage: result.coverage };
  } finally {
    await worker.close();
    await events.close();
    await queue.removeJobScheduler("qa");
    await queue.obliterate();
    await queue.close();
  }
}

async function main() {
  const [teamId, connectionId, option] = process.argv.slice(2);
  if (![teamId, connectionId].every((id) => /^[1-9]\d*$/.test(id || "")) || (option && !["--refresh", "--scheduled", "--bulk"].includes(option))) {
    throw new Error("Use node scripts/shopify-preview.js TEAM_ID CONNECTION_ID [--refresh|--scheduled|--bulk].");
  }
  const connection = await db.Connection.findOne({ where: {
    id: connectionId, team_id: teamId, type: "api", subType: "shopify", active: true,
  } });
  if (!connection) throw new Error("Select an active Shopify connection in this team.");
  const source = getSourceById("shopify");
  assertSourceServerEnabled(source);
  if (option === "--refresh") await run({ name: "refresh", data: { id: connection.id } });
  const scheduled = option === "--scheduled" ? await scheduledRefresh(connection.id) : undefined;
  const bulk = option === "--bulk" ? await bulkRefresh(connection) : undefined;
  const recent = await source.backend.actions.previewOrders({ connection });
  const results = await reports(connection, [
    ["orders", "orders_placed"], ["orders", "cancellations"], ["refunds", "successful_refunds"], ["fulfillment", "open_fulfillment"],
  ].map(([resource, metric]) => ({ source: "shopify", mode: "metric", resource, metric, range: { preset: "last_7_complete_days" } })));
  const output = { store: connection.host, teamId: connection.team_id, connectionId: connection.id,
    verifiedAt: new Date(), scheduled, bulk, recent, reports: results };
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
}

main().catch((error) => {
  console.error(error.message); // oxlint-disable-line no-console
  process.exitCode = 1;
}).finally(async () => {
  await db.sequelize.close();
  process.exit(process.exitCode || 0);
});
