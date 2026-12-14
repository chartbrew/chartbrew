module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("ShopifySync", {
      connectionId: { type: Sequelize.INTEGER, primaryKey: true, allowNull: false, references: { model: "Connection", key: "id" }, onDelete: "CASCADE" },
      teamId: { type: Sequelize.INTEGER, allowNull: false },
      domain: { type: Sequelize.STRING, allowNull: false },
      shop: { type: Sequelize.JSON },
      publishedRevision: { type: Sequelize.UUID },
      coverage: { type: Sequelize.JSON },
      pendingRevision: { type: Sequelize.UUID },
      window: { type: Sequelize.JSON },
      cursor: { type: Sequelize.TEXT },
      lease: { type: Sequelize.UUID },
      leaseUntil: { type: Sequelize.DATE },
      disabled: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.createTable("ShopifyOrderFact", {
      connectionId: { type: Sequelize.INTEGER, primaryKey: true, allowNull: false, references: { model: "Connection", key: "id" }, onDelete: "CASCADE" },
      revision: { type: Sequelize.UUID, primaryKey: true, allowNull: false },
      orderId: { type: Sequelize.STRING(96), primaryKey: true, allowNull: false },
      placedAt: { type: Sequelize.DATE, allowNull: false },
      fact: { type: Sequelize.JSON, allowNull: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.createTable("ShopifyRefundFact", {
      connectionId: { type: Sequelize.INTEGER, primaryKey: true, allowNull: false, references: { model: "Connection", key: "id" }, onDelete: "CASCADE" },
      revision: { type: Sequelize.UUID, primaryKey: true, allowNull: false },
      transactionId: { type: Sequelize.STRING(96), primaryKey: true, allowNull: false },
      orderId: { type: Sequelize.STRING(96), allowNull: false },
      processedAt: { type: Sequelize.DATE },
      fact: { type: Sequelize.JSON, allowNull: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex("ShopifyOrderFact", ["connectionId", "revision", "placedAt"]);
    await queryInterface.addIndex("ShopifyRefundFact", ["connectionId", "revision", "processedAt"]);
  },

  async down(queryInterface) {
    await queryInterface.dropTable("ShopifyRefundFact");
    await queryInterface.dropTable("ShopifyOrderFact");
    await queryInterface.dropTable("ShopifySync");
  },
};
