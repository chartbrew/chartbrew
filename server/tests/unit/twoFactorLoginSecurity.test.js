import { afterEach, describe, expect, it, vi } from "vitest";

const db = require("../../models/models");
const UserController = require("../../controllers/UserController");
const { TOTP } = require("otpauth");

afterEach(() => vi.restoreAllMocks());

describe("two-factor login security", () => {
  it("rejects a valid code without a password challenge", async () => {
    const totp = new TOTP();
    const user = { id: 7, sessionVersion: 0 };
    vi.spyOn(db.User2fa, "findByPk").mockResolvedValue({ user_id: 7, secret: totp.secret.base32, isEnabled: true });
    vi.spyOn(db.User, "findOne").mockResolvedValue(user);

    await expect(new UserController().validate2FaLogin(7, "method", totp.generate())).rejects.toBeDefined();
  });

  it("rejects a missing method without a null dereference", async () => {
    vi.spyOn(db.User2fa, "findByPk").mockResolvedValue(null);

    await expect(new UserController().validate2FaLogin(7, "missing", "123456"))
      .rejects.not.toBeInstanceOf(TypeError);
  });
});
