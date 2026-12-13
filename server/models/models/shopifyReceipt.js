module.exports = (sequelize, DataTypes) => sequelize.define("ShopifyReceipt", {
  deliveryId: { type: DataTypes.STRING(128), primaryKey: true, allowNull: false },
  appId: { type: DataTypes.STRING(80), primaryKey: true, allowNull: false },
  topic: { type: DataTypes.STRING(80), primaryKey: true, allowNull: false },
  domain: { type: DataTypes.STRING, allowNull: false },
  generation: { type: DataTypes.UUID },
  referencesJson: { type: DataTypes.JSON },
  status: { type: DataTypes.STRING(24), allowNull: false },
  triggeredAt: { type: DataTypes.DATE },
  retryAt: { type: DataTypes.DATE },
  processedAt: { type: DataTypes.DATE },
}, { freezeTableName: true });
