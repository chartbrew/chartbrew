module.exports = (sequelize, DataTypes) => sequelize.define("ShopifyInstallation", {
  shopId: { type: DataTypes.STRING(96), primaryKey: true, allowNull: false },
  appId: { type: DataTypes.STRING(80), primaryKey: true, allowNull: false },
  domain: { type: DataTypes.STRING, allowNull: false },
  connectionId: { type: DataTypes.INTEGER, unique: true },
  teamId: { type: DataTypes.INTEGER },
  generation: { type: DataTypes.UUID, allowNull: false },
  status: { type: DataTypes.STRING(20), allowNull: false },
  reportIds: {
    type: DataTypes.JSON,
    get() {
      const ids = this.getDataValue("reportIds");
      return typeof ids === "string" ? JSON.parse(ids) : ids || [];
    },
  },
  allowedReportIds: {
    type: DataTypes.JSON,
    get() {
      const ids = this.getDataValue("allowedReportIds");
      // Installations created before report permissions already have approved, shared reports.
      return typeof ids === "string" ? JSON.parse(ids) : ids ?? this.reportIds;
    },
  },
  reportManagers: {
    type: DataTypes.JSON,
    get() {
      const members = this.getDataValue("reportManagers");
      return typeof members === "string" ? JSON.parse(members) : members || [];
    },
  },
  reportInstance: {
    type: DataTypes.JSON,
    get() {
      const instance = this.getDataValue("reportInstance");
      return typeof instance === "string" ? JSON.parse(instance) : instance;
    },
  },
  credentials: { type: DataTypes.TEXT },
  installedAt: { type: DataTypes.DATE, allowNull: false },
  uninstalledAt: { type: DataTypes.DATE },
}, { freezeTableName: true });
