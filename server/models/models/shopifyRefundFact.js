module.exports = (sequelize, DataTypes) => sequelize.define("ShopifyRefundFact", {
  connectionId: { type: DataTypes.INTEGER, primaryKey: true, allowNull: false },
  revision: { type: DataTypes.UUID, primaryKey: true, allowNull: false },
  transactionId: { type: DataTypes.STRING(96), primaryKey: true, allowNull: false },
  orderId: { type: DataTypes.STRING(96), allowNull: false },
  processedAt: { type: DataTypes.DATE },
  fact: { type: DataTypes.JSON, allowNull: false },
}, { freezeTableName: true });
