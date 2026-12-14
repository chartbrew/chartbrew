module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("ShopifyInstallation", "allowedReportIds", { type: Sequelize.JSON });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn("ShopifyInstallation", "allowedReportIds");
  },
};
