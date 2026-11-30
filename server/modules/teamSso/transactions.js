const crypto = require("node:crypto");
const { Op } = require("sequelize");

const db = require("../../models/models");
const { encrypt, decrypt } = require("../cbCrypto");

const lifetime = 10 * 60 * 1000;
const random = () => crypto.randomBytes(32).toString("base64url");
const hash = (value) => crypto.createHash("sha256").update(value).digest("hex");

async function put(key, value, expires = Date.now() + lifetime) {
  await db.SsoTransaction.destroy({ where: { expires: { [Op.lte]: new Date() } } });
  await db.SsoTransaction.create({ id: hash(key), value: encrypt(JSON.stringify(value)), expires });
}

async function issue(value) {
  const key = random();
  await put(key, value);
  return key;
}

async function read(key, consume = true, transaction) {
  if (typeof key !== "string" || !key || key.length > 512) return null;
  const where = { id: hash(key), expires: { [Op.gt]: new Date() } };
  const row = await db.SsoTransaction.findOne({ where, transaction });
  if (!row || (consume && !(await db.SsoTransaction.destroy({ where, transaction })))) return null;
  return JSON.parse(decrypt(row.value));
}

module.exports = { hash, random, put, issue, read, lifetime };
