const definitions = require("../../modules/teamSso/schema");

module.exports = (sequelize, types) => sequelize.define("TeamSso", definitions(types).TeamSso, {
  freezeTableName: true,
});
