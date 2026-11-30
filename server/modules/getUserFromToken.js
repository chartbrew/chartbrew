/* This module gets the user information from the token, but doesn't fail in any way */
const db = require("../models/models");
const sso = require("./teamSso/access");
const userResponse = require("./userResponse");
const verifySessionToken = require("./verifySessionToken");

module.exports = async (req, res, next) => {
  const token = req.headers.authorization ? req.headers.authorization.replace("Bearer ", "") : "";
  if (!token) return next();

  let decoded;
  try {
    decoded = verifySessionToken(token);
  } catch (err) {
    try { decoded = sso.verifyScoped(token); } catch { return next(); }
  }

  if (!decoded?.id) return next();

  if (!await sso.authorize(req, decoded)) return next();
  if (await db.TokenBlacklist.findOne({ where: { token } })) return next();

  return db.User.findByPk(decoded.id)
    .then((user) => {
      if (!user || !verifySessionToken.isCurrentSession(decoded, user)) return next();

      const userObj = userResponse(user);
      userObj.token = token;
      userObj.admin = decoded.ssoTeam ? false : user.admin;

      req.user = userObj;
      return next();
    })
    .catch((error) => { return res.status(400).send(error); });
};
