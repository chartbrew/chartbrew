const db = require("../models/models");
const { getAlertDestinations } = require("../modules/alerts/destinations");
const { markChartDatasetIntelligenceStale } = require("../modules/datasetIntelligence/profileLifecycle");

function findById(id) {
  return db.Alert.findOne({
    where: {
      id,
    },
    include: [{ model: db.AlertIntegration }],
  });
}

async function save({ teamId, chartId, current, data }) {
  const cdcId = data.cdc_id ?? current?.cdc_id;
  if ((data.chart_id != null && String(data.chart_id) !== chartId) || typeof cdcId !== "string") {
    throw new Error("403");
  }

  const config = await db.ChartDatasetConfig.findOne({
    attributes: ["id"],
    where: { id: cdcId, chart_id: chartId },
  });
  if (!config) throw new Error("403");

  const recipients = data.recipients ?? current?.recipients ?? [];
  const links = data.alertIntegrations ?? [];
  if (!await getAlertDestinations(teamId, recipients, links)) throw new Error("403");

  const fields = ["type", "rules", "mediums", "active", "oneTime", "timeout"];
  const values = Object.fromEntries(fields.filter((key) => key in data).map((key) => [key, data[key]]));
  const payload = { ...values, chart_id: chartId, cdc_id: config.id, recipients };
  const alert = await db.sequelize.transaction(async (transaction) => {
    const saved = current
      ? await current.update(payload, { transaction })
      : await db.Alert.create(payload, { transaction });

    await Promise.all(links.map((link) => {
      const existing = current?.AlertIntegrations.find((item) => item.integration_id === link.integration_id);
      if (existing) return existing.update({ enabled: link.enabled }, { transaction });

      return db.AlertIntegration.create({
        alert_id: saved.id,
        integration_id: link.integration_id,
        enabled: link.enabled,
      }, { transaction });
    }));
    return saved;
  });

  await markChartDatasetIntelligenceStale(alert.chart_id);
  return findById(alert.id);
}

async function remove(id) {
  const alert = await findById(id);
  const removed = await db.Alert.destroy({
    where: {
      id,
    },
  });
  await markChartDatasetIntelligenceStale(alert?.chart_id);
  return removed;
}

function getByChartId(chartId) {
  return db.Alert.findAll({
    where: {
      chart_id: chartId,
    },
    include: [{ model: db.AlertIntegration }],
  });
}

function getByCdcId(cdcId) {
  return db.Alert.findAll({
    where: {
      cdc_id: cdcId,
    },
  });
}

module.exports = {
  findById,
  save,
  remove,
  getByChartId,
  getByCdcId,
};
