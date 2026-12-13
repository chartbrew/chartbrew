module.exports = (sequelize, DataTypes) => sequelize.define("ShopifyTemplateItem", {
  connectionId: { type: DataTypes.INTEGER, primaryKey: true },
  projectId: { type: DataTypes.INTEGER, primaryKey: true },
  key: { type: DataTypes.STRING(128), primaryKey: true },
  resourceId: { type: DataTypes.INTEGER, allowNull: false },
}, { freezeTableName: true });
