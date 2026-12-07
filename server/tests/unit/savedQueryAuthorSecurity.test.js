import { afterEach, describe, expect, it, vi } from "vitest";
import { Sequelize, DataTypes } from "sequelize";

const db = require("../../models/models");
const SavedQueryController = require("../../controllers/SavedQueryController");

afterEach(() => vi.restoreAllMocks());

describe("saved query author data", () => {
  it("returns the author name and icon without credentials or login state", async () => {
    const sequelize = new Sequelize({ dialect: "sqlite", storage: ":memory:", logging: false });
    try {
      const User = require("../../models/models/user")(sequelize, DataTypes);
      const Team = sequelize.define("Team", { id: { type: DataTypes.INTEGER, primaryKey: true } }, { freezeTableName: true });
      const SavedQuery = require("../../models/models/savedquery")(sequelize, DataTypes);
      SavedQuery.associate({ User, Team, SavedQuery });
      await sequelize.sync();
      const user = await User.create({
        name: "Author", email: "author@example.com", password: "password-hash", icon: "AU",
        passwordResetToken: "reset-token", twoFactorChallenge: "123e4567-e89b-42d3-a456-426614174000",
      });
      await Team.create({ id: 1 });
      const query = await SavedQuery.create({ user_id: user.id, team_id: 1, query: "SELECT 1", type: "mysql" });
      const localOptions = (options) => ({
        ...options, include: options.include.map((include) => ({ ...include, model: User })),
      });
      vi.spyOn(db.SavedQuery, "findOne").mockImplementation((options) => SavedQuery.findOne(localOptions(options)));
      vi.spyOn(db.SavedQuery, "findAll").mockImplementation((options) => SavedQuery.findAll(localOptions(options)));
      const controller = new SavedQueryController();
      const results = [
        await controller.findById(query.id),
        await controller.findByIdAndTeam(query.id, 1),
        ...(await controller.findByTeam(1, "mysql")),
      ];

      for (const result of results) {
        expect(result.toJSON().User).toEqual({ id: user.id, name: "Author", icon: "AU" });
      }
    } finally {
      await sequelize.close();
    }
  });
});
