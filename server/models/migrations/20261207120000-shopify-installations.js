module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("ShopifyInstallation", {
      shopId: { type: Sequelize.STRING(96), primaryKey: true, allowNull: false },
      appId: { type: Sequelize.STRING(80), primaryKey: true, allowNull: false },
      domain: { type: Sequelize.STRING, allowNull: false },
      connectionId: { type: Sequelize.INTEGER, unique: true },
      teamId: { type: Sequelize.INTEGER },
      generation: { type: Sequelize.UUID, allowNull: false },
      status: { type: Sequelize.STRING(20), allowNull: false },
      credentials: { type: Sequelize.TEXT },
      installedAt: { type: Sequelize.DATE, allowNull: false },
      uninstalledAt: { type: Sequelize.DATE },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.createTable("ShopifyLink", {
      digest: { type: Sequelize.STRING(64), primaryKey: true, allowNull: false },
      shopId: { type: Sequelize.STRING(96), allowNull: false },
      appId: { type: Sequelize.STRING(80), allowNull: false },
      generation: { type: Sequelize.UUID, allowNull: false },
      teamId: { type: Sequelize.INTEGER },
      projectId: { type: Sequelize.INTEGER },
      userId: { type: Sequelize.INTEGER },
      subject: { type: Sequelize.STRING, allowNull: false },
      expiresAt: { type: Sequelize.DATE, allowNull: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.createTable("ShopifyErasure", {
      connectionId: { type: Sequelize.INTEGER, primaryKey: true, allowNull: false },
      orderHash: { type: Sequelize.STRING(64), primaryKey: true, allowNull: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.createTable("ShopifyReceipt", {
      deliveryId: { type: Sequelize.STRING(128), primaryKey: true, allowNull: false },
      appId: { type: Sequelize.STRING(80), primaryKey: true, allowNull: false },
      topic: { type: Sequelize.STRING(80), primaryKey: true, allowNull: false },
      domain: { type: Sequelize.STRING, allowNull: false },
      generation: { type: Sequelize.UUID },
      referencesJson: { type: Sequelize.JSON },
      status: { type: Sequelize.STRING(24), allowNull: false },
      triggeredAt: { type: Sequelize.DATE },
      processedAt: { type: Sequelize.DATE },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex("ShopifyInstallation", ["appId", "domain"], { unique: true });
    await queryInterface.addIndex("ShopifyReceipt", ["status", "createdAt"]);
    await queryInterface.addIndex("ShopifyLink", ["expiresAt"]);
  },
  async down(queryInterface) {
    await queryInterface.dropTable("ShopifyReceipt");
    await queryInterface.dropTable("ShopifyErasure");
    await queryInterface.dropTable("ShopifyLink");
    await queryInterface.dropTable("ShopifyInstallation");
  },
};
