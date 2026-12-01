const definitions = require("../../modules/teamSso/schema");

module.exports = (sequelize, types) => sequelize.define("SsoIdentity", definitions(types).SsoIdentity, {
  freezeTableName: true,
});
