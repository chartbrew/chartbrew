module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("ShopifyInstallation", "reportIds", { type: Sequelize.JSON });
    await queryInterface.addColumn("ShopifyLink", "purpose", {
      type: Sequelize.STRING(16), allowNull: false, defaultValue: "connect",
    });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn("ShopifyLink", "purpose");
    await queryInterface.removeColumn("ShopifyInstallation", "reportIds");
  },
};
