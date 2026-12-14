module.exports = (sequelize, DataTypes) => sequelize.define("ShopifySync", {
  connectionId: { type: DataTypes.INTEGER, primaryKey: true, allowNull: false },
  teamId: { type: DataTypes.INTEGER, allowNull: false },
  domain: { type: DataTypes.STRING, allowNull: false },
  shop: { type: DataTypes.JSON },
  publishedRevision: { type: DataTypes.UUID },
  coverage: { type: DataTypes.JSON },
  pendingRevision: { type: DataTypes.UUID },
  window: { type: DataTypes.JSON },
  cursor: { type: DataTypes.TEXT },
  lease: { type: DataTypes.UUID },
  leaseUntil: { type: DataTypes.DATE },
  disabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
}, { freezeTableName: true });
