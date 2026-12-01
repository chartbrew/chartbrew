const definitions = require("../../modules/teamSso/schema");

module.exports = (sequelize, types) => sequelize.define("SsoTransaction", definitions(types).SsoTransaction, {
  freezeTableName: true,
});
