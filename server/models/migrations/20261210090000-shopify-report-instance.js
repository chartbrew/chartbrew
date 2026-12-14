module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("ShopifyInstallation", "reportInstance", { type: Sequelize.JSON });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn("ShopifyInstallation", "reportInstance");
  },
};
