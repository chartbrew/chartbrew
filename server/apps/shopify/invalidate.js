const fs = require("node:fs/promises");
const path = require("node:path");
const db = require("../../models/models");
const runtimeCache = require("../../modules/runtimeCache");
const requestCache = require("../../controllers/DataRequestCacheController");

async function clearVariants(scope, id) {
  const key = runtimeCache.registryKey(scope, id);
  const entries = await runtimeCache.store.hgetall(key);
  await Promise.all(Object.keys(entries || {}).map((entry) => runtimeCache.store.del(entry)));
  await runtimeCache.store.del(key);
}

async function unlinkFile(filename) {
  try {
    await fs.unlink(filename);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

async function invalidate(connectionId, storageRoot = path.resolve(__dirname, "../..")) {
  const requests = await db.DataRequest.findAll({ where: { connection_id: connectionId }, attributes: ["id", "dataset_id"], raw: true });
  if (!requests.length) return;
  await Promise.all(requests.map(({ id }) => requestCache.remove(id)));
  const datasets = [...new Set(requests.map((request) => request.dataset_id))];
  const configs = await db.ChartDatasetConfig.findAll({ where: { dataset_id: datasets }, attributes: ["chart_id"], raw: true });
  const charts = [...new Set(configs.map((config) => config.chart_id))];
  await Promise.all(datasets.map((id) => clearVariants("dataset", id)));
  await db.DatasetIntelligence.update({ profile: null, fingerprint: null, status: "pending" }, { where: { dataset_id: datasets } });
  if (!charts.length) return;
  await Promise.all(charts.map((id) => clearVariants("chart", id)));
  const affected = await db.Chart.findAll({ where: { id: charts }, attributes: ["project_id"], raw: true });
  const projects = await db.Project.findAll({
    where: { id: [...new Set(affected.map((chart) => chart.project_id))] }, attributes: ["id", "currentSnapshot"],
  });
  for (const project of projects) {
    if (/^\/?uploads\/snapshots\/snap-[\w-]+\.png$/.test(project.currentSnapshot || "")) {
      // oxlint-disable-next-line no-await-in-loop
      await unlinkFile(path.join(storageRoot, "uploads/snapshots", path.basename(project.currentSnapshot)));
    }
  }
  await Promise.all(charts.map((id) => unlinkFile(path.join(storageRoot, ".cache", `chart-${id}.txt`))));
  await db.sequelize.transaction(async (transaction) => {
    await db.ChartCache.destroy({ where: { chart_id: charts }, transaction });
    await db.Chart.update({ preparedData: null, preparedDataUpdatedAt: null, preparedDataFingerprint: null,
      preparedDataVisualizationFingerprint: null, preparedDataSourceFingerprint: null, chartData: null, chartDataUpdated: null }, { where: { id: charts }, transaction });
    await db.Project.update({ currentSnapshot: null }, { where: { id: projects.map((project) => project.id) }, transaction });
  });
}

module.exports = invalidate;
