const Sequelize = require("sequelize");

const columns = {
  twoFactorChallenge: { type: Sequelize.UUID },
  twoFactorAttempts: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
  twoFactorAttemptWindow: { type: Sequelize.DATE },
};

module.exports = {
  async up(queryInterface) {
    const existing = await queryInterface.describeTable("User");
    for (const [name, definition] of Object.entries(columns)) {
      if (!existing[name]) {
        // oxlint-disable-next-line no-await-in-loop
        await queryInterface.addColumn("User", name, definition);
      }
    }
  },

  async down(queryInterface) {
    const existing = await queryInterface.describeTable("User");
    for (const name of Object.keys(columns).reverse()) {
      if (existing[name]) {
        // oxlint-disable-next-line no-await-in-loop
        await queryInterface.removeColumn("User", name);
      }
    }
  },
};
