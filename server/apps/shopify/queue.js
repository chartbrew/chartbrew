const { Queue, Worker } = require("bullmq");
const { Op } = require("sequelize");
const { getQueueOptions } = require("../../redisConnection");
const { isSourceServerEnabled } = require("../../sources/sourceAvailability");
const { sync } = require("../../sources/plugins/shopify/shopify.sync");
const db = require("../../models/models");
const { processReceipt, orderTopics } = require("./webhooks");
const invalidate = require("./invalidate");

const MINUTE = 60000;
const enabled = () => isSourceServerEnabled({ id: "shopify", type: "api" });

async function schedule(queue, time = Date.now()) {
  const due = { status: ["pending", "invalidate"], [Op.or]: [{ retryAt: null }, { retryAt: { [Op.lte]: new Date(time) } }] };
  const fetchReceipts = (topic) => db.ShopifyReceipt.findAll({
    where: { ...due, topic }, attributes: ["appId", "topic", "deliveryId"],
    order: [["updatedAt", "ASC"], ["deliveryId", "ASC"]], limit: 250, raw: true,
  });
  const [deletions, imports] = await Promise.all([
    fetchReceipts({ [Op.notIn]: orderTopics }), fetchReceipts(orderTopics),
  ]);
  const jobs = [...deletions, ...imports].map((key) => ({
    name: "delivery", data: key,
    opts: { priority: orderTopics.includes(key.topic) ? 10 : 1, deduplication: { id: [key.appId, key.topic, key.deliveryId].join("-") } },
  }));
  if (enabled()) {
    const stores = Math.floor(time / MINUTE) % 15 === 0
      ? await db.Connection.findAll({ where: { type: "api", subType: "shopify", active: true }, attributes: ["id"], raw: true })
      : await db.ShopifySync.findAll({ where: { disabled: false, pendingRevision: { [Op.ne]: null } },
        attributes: [["connectionId", "id"]], raw: true });
    jobs.push(...stores.map(({ id }) => ({
      name: "refresh", data: { id }, opts: { priority: 10, deduplication: { id: `shop-${id}` } },
    })));
  }
  if (jobs.length) await queue.addBulk(jobs);
  await db.ShopifyIntent.destroy({ where: { expiresAt: { [Op.lt]: new Date(time) } } });
  await db.ShopifyLink.destroy({ where: { expiresAt: { [Op.lt]: new Date(time) } } });
  await db.ShopifyReceipt.destroy({ where: { status: ["done", "ignored"], processedAt: { [Op.lt]: new Date(time - 30 * 86400000) } } });
}

async function run(job, queue) {
  if (job.name === "schedule") return schedule(queue, job.timestamp);
  if (job.name === "delivery") {
    try {
      return await processReceipt(job.data, { invalidate, refresh: (connection, options) => {
        if (!enabled()) throw new Error("Shopify source is disabled.");
        return sync(connection, options);
      } });
    } catch (error) {
      await db.ShopifyReceipt.update({ retryAt: new Date(Date.now() + 5 * MINUTE) }, {
        where: { ...job.data, status: ["pending", "invalidate"] },
      });
      throw error;
    }
  }
  if (!enabled()) return undefined;
  const connection = await db.Connection.findOne({ where: { id: job.data.id, type: "api", subType: "shopify", active: true } });
  if (!connection) return undefined;
  return sync(connection);
}

function startShopifyWorker() {
  const queue = new Queue("shopifyReports", getQueueOptions());
  const log = () => console.warn("Shopify report worker needs attention."); // oxlint-disable-line no-console
  queue.on("error", log);
  queue.upsertJobScheduler("minute", { pattern: "* * * * *", tz: "UTC" }, { name: "schedule" }).catch(log);
  const worker = new Worker(queue.name, (job) => run(job, queue), {
    connection: queue.opts.connection, concurrency: 3, lockDuration: 300000,
  });
  worker.on("error", log);
  worker.on("failed", log);
  return { queue, worker };
}

module.exports = { run, schedule, startShopifyWorker };
