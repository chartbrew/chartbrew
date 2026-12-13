module.exports = (sequelize, DataTypes) => sequelize.define("ShopifyIntent", {
  digest: { type: DataTypes.STRING(64), primaryKey: true },
  appId: { type: DataTypes.STRING(80), allowNull: false },
  domain: { type: DataTypes.STRING, allowNull: false },
  userId: { type: DataTypes.INTEGER, allowNull: false },
  teamId: { type: DataTypes.INTEGER, allowNull: false },
  projectId: { type: DataTypes.INTEGER, allowNull: false },
  expiresAt: { type: DataTypes.DATE, allowNull: false },
}, { freezeTableName: true });
