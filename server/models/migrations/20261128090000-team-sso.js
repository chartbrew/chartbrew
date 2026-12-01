const types = require("sequelize");
const definitions = require("../../modules/teamSso/schema");

module.exports = {
  async up(queryInterface) {
    for (const [name, fields] of Object.entries(definitions(types))) {
      // oxlint-disable-next-line no-await-in-loop
      await queryInterface.createTable(name, {
        ...fields,
        createdAt: { type: types.DATE, allowNull: false },
        updatedAt: { type: types.DATE, allowNull: false },
      });
    }
    await queryInterface.addIndex("TeamSso", ["domain", "verified"]);
    await queryInterface.addIndex("SsoTransaction", ["expires"]);
  },
  async down(queryInterface) {
    await queryInterface.dropTable("SsoTransaction");
    await queryInterface.dropTable("SsoIdentity");
    await queryInterface.dropTable("TeamSso");
  },
};
