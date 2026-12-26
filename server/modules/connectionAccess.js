const db = require("../models/models");

function hasProjectAccess(connection, projectIds) {
  if (projectIds === undefined) return true;
  return Array.isArray(projectIds) && Array.isArray(connection.project_ids)
    && connection.project_ids.some((id) => projectIds.includes(Number(id)));
}

async function canUseConnections(ids, teamId, projectIds, transaction) {
  if (!ids.length) return true;
  if (!ids.every((id) => (typeof id === "string" || typeof id === "number")
    && /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id)))) {
    return false;
  }

  const connectionIds = [...new Set(ids.map(Number))];
  const connections = await db.Connection.findAll({
    attributes: ["id", "project_ids"],
    where: { id: connectionIds, team_id: teamId },
    transaction,
  });

  return connections.length === connectionIds.length
    && connections.every((connection) => hasProjectAccess(connection, projectIds));
}

module.exports = { canUseConnections, hasProjectAccess };
