module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("ShopifyInstallation", "reportManagers", { type: Sequelize.JSON });
    await queryInterface.addColumn("ShopifyReceipt", "retryAt", { type: Sequelize.DATE });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn("ShopifyReceipt", "retryAt");
    await queryInterface.removeColumn("ShopifyInstallation", "reportManagers");
  },
};
