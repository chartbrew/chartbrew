module.exports = (sequelize, DataTypes) => sequelize.define("ShopifyLink", {
  digest: { type: DataTypes.STRING(64), primaryKey: true, allowNull: false },
  shopId: { type: DataTypes.STRING(96), allowNull: false },
  appId: { type: DataTypes.STRING(80), allowNull: false },
  generation: { type: DataTypes.UUID, allowNull: false },
  teamId: { type: DataTypes.INTEGER },
  projectId: { type: DataTypes.INTEGER },
  userId: { type: DataTypes.INTEGER },
  purpose: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "connect" },
  subject: { type: DataTypes.STRING, allowNull: false },
  authorization: { type: DataTypes.JSON },
  expiresAt: { type: DataTypes.DATE, allowNull: false },
}, { freezeTableName: true });
