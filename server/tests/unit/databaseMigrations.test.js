import {
  describe, expect, it, vi
} from "vitest";
import { DataTypes, Sequelize } from "sequelize";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { shouldMigrateOnStartup } = require("../../modules/databaseMigrations");
const repairMigration = require(
  "../../models/migrations/20260814100000-repair-ai-message-access-columns.js"
);
const historyScopeMigration = require("../../models/migrations/20261029100000-add-ai-message-access-scope.js");

describe("database migrations", () => {
  it("resumes an interrupted two-factor migration and preserves existing attempts", async () => {
    const migration = require("../../models/migrations/20261207090000-two-factor-login-attempts.js");
    const sequelize = new Sequelize({ dialect: "sqlite", storage: ":memory:", logging: false });
    const queryInterface = sequelize.getQueryInterface();

    try {
      await queryInterface.createTable("User", {
        id: { type: DataTypes.INTEGER, primaryKey: true },
        twoFactorChallenge: { type: DataTypes.UUID },
        twoFactorAttempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      });
      await queryInterface.bulkInsert("User", [{ id: 1, twoFactorAttempts: 3 }]);

      await migration.up(queryInterface);
      await migration.up(queryInterface);
      const [users] = await sequelize.query("SELECT * FROM User");
      expect(users).toEqual([{ id: 1, twoFactorChallenge: null, twoFactorAttempts: 3, twoFactorAttemptWindow: null }]);

      await queryInterface.removeColumn("User", "twoFactorAttemptWindow");
      await migration.down(queryInterface);
      expect(Object.keys(await queryInterface.describeTable("User"))).toEqual(["id"]);
    } finally {
      await sequelize.close();
    }
  });

  it("adds a nullable history scope without assigning access to old messages", async () => {
    const queryInterface = {
      addColumn: vi.fn().mockResolvedValue(),
      describeTable: vi.fn().mockResolvedValue({}),
    };
    await historyScopeMigration.up(queryInterface);
    expect(queryInterface.addColumn).toHaveBeenCalledWith("AiMessage", "workspace_access_scope",
      expect.objectContaining({ allowNull: true }));
    queryInterface.addColumn.mockClear();
    queryInterface.describeTable.mockResolvedValue({ workspace_access_scope: {} });
    await historyScopeMigration.up(queryInterface);
    expect(queryInterface.addColumn).not.toHaveBeenCalled();
  });

  it("runs migrations automatically only in production", () => {
    expect(shouldMigrateOnStartup("production")).toBe(true);
    expect(shouldMigrateOnStartup("development")).toBe(false);
    expect(shouldMigrateOnStartup("test")).toBe(false);
    expect(shouldMigrateOnStartup()).toBe(false);
  });

  it("repairs missing AI message access columns", async () => {
    const queryInterface = {
      addColumn: vi.fn().mockResolvedValue(),
      describeTable: vi.fn().mockResolvedValue({}),
    };

    await repairMigration.up(queryInterface);

    expect(queryInterface.addColumn).toHaveBeenCalledWith(
      "AiMessage",
      "sensitive_workspace_context",
      expect.objectContaining({ allowNull: false, defaultValue: false })
    );
    expect(queryInterface.addColumn).toHaveBeenCalledWith(
      "AiMessage",
      "workspace_access_version",
      expect.objectContaining({ allowNull: true })
    );
  });

  it("does not change existing AI message access columns", async () => {
    const queryInterface = {
      addColumn: vi.fn().mockResolvedValue(),
      describeTable: vi.fn().mockResolvedValue({
        sensitive_workspace_context: {},
        workspace_access_version: {},
      }),
    };

    await repairMigration.up(queryInterface);

    expect(queryInterface.addColumn).not.toHaveBeenCalled();
  });

  it("does not remove columns during rollback because they can predate the repair", async () => {
    const queryInterface = {
      removeColumn: vi.fn().mockResolvedValue(),
    };

    await repairMigration.down(queryInterface);

    expect(queryInterface.removeColumn).not.toHaveBeenCalled();
  });
});
