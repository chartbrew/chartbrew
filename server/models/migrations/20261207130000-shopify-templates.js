module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("ShopifyTemplateItem", {
      connectionId: { type: Sequelize.INTEGER, primaryKey: true, allowNull: false,
        references: { model: "Connection", key: "id" }, onDelete: "CASCADE" },
      projectId: { type: Sequelize.INTEGER, primaryKey: true, allowNull: false,
        references: { model: "Project", key: "id" }, onDelete: "CASCADE" },
      key: { type: Sequelize.STRING(128), primaryKey: true, allowNull: false },
      resourceId: { type: Sequelize.INTEGER, allowNull: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable("ShopifyTemplateItem");
  },
};
