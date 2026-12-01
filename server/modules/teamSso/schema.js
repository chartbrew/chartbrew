// Shared by the initial migration and Sequelize models.
function definitions(T) {
  const team = {
    type: T.INTEGER, allowNull: false, references: { model: "Team", key: "id" }, onDelete: "CASCADE",
  };
  return {
    TeamSso: {
      team_id: { ...team, primaryKey: true },
      active: T.TEXT("medium"),
      draft: T.TEXT("medium"),
      tested: T.UUID,
      revision: T.UUID,
      required: { type: T.BOOLEAN, allowNull: false, defaultValue: false },
      recovery: T.JSON,
      branding: T.TEXT("medium"),
      domain: T.STRING(253),
      challenge: T.STRING,
      verified: { type: T.BOOLEAN, allowNull: false, defaultValue: false },
    },
    SsoIdentity: {
      id: { type: T.STRING(64), primaryKey: true },
      team_id: team,
      user_id: { type: T.INTEGER, allowNull: false, references: { model: "User", key: "id" }, onDelete: "CASCADE" },
    },
    SsoTransaction: {
      id: { type: T.STRING(64), primaryKey: true },
      value: { type: T.TEXT("medium"), allowNull: false },
      expires: { type: T.DATE, allowNull: false },
    },
  };
}

module.exports = definitions;
