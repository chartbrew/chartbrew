module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("ShopifyLink", "authorization", { type: Sequelize.JSON, allowNull: true });
  },
  async down(queryInterface) {
    await queryInterface.removeColumn("ShopifyLink", "authorization");
  },
};
