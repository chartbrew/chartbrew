module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("ShopifyIntent", {
      digest: { type: Sequelize.STRING(64), primaryKey: true, allowNull: false },
      appId: { type: Sequelize.STRING(80), allowNull: false },
      domain: { type: Sequelize.STRING, allowNull: false },
      userId: { type: Sequelize.INTEGER, allowNull: false },
      teamId: { type: Sequelize.INTEGER, allowNull: false },
      projectId: { type: Sequelize.INTEGER, allowNull: false },
      expiresAt: { type: Sequelize.DATE, allowNull: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex("ShopifyIntent", ["expiresAt"]);
  },
  async down(queryInterface) {
    await queryInterface.dropTable("ShopifyIntent");
  },
};
