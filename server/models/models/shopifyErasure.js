module.exports = (sequelize, DataTypes) => sequelize.define("ShopifyErasure", {
  connectionId: { type: DataTypes.INTEGER, primaryKey: true, allowNull: false },
  orderHash: { type: DataTypes.STRING(64), primaryKey: true, allowNull: false },
}, { freezeTableName: true });
