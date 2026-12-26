const db = require("../../models/models");

async function getAlertDestinations(teamId, recipients, links) {
  if (!Array.isArray(recipients) || !Array.isArray(links)
    || recipients.some((email) => typeof email !== "string")
    || links.some((link) => typeof link?.integration_id !== "string")) {
    return null;
  }

  const ids = [...new Set(links.map((link) => link.integration_id))];
  if (ids.length !== links.length) return null;
  const integrations = ids.length ? await db.Integration.findAll({
    where: { team_id: teamId, id: ids },
  }) : [];
  if (integrations.length !== ids.length) return null;

  if (recipients.length) {
    const members = await db.User.findAll({
      attributes: ["email"],
      where: { email: recipients },
      include: [{ model: db.TeamRole, attributes: [], where: { team_id: teamId } }],
    });
    const emails = new Set(members.map((member) => member.email));
    if (!recipients.every((email) => emails.has(email))) return null;
  }

  return { integrations, recipients };
}

module.exports = { getAlertDestinations };
