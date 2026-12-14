module.exports = (sequelize, DataTypes) => sequelize.define("ShopifyOrderFact", {
  connectionId: { type: DataTypes.INTEGER, primaryKey: true, allowNull: false },
  revision: { type: DataTypes.UUID, primaryKey: true, allowNull: false },
  orderId: { type: DataTypes.STRING(96), primaryKey: true, allowNull: false },
  placedAt: { type: DataTypes.DATE, allowNull: false },
  fact: { type: DataTypes.JSON, allowNull: false },
}, { freezeTableName: true });
