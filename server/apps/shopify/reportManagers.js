const db = require("../../models/models");
const { httpError } = require("./auth");

function installation(staff, transaction) {
  return db.ShopifyInstallation.findOne({
    where: { appId: staff.appId, shopId: staff.shopId, domain: staff.domain, status: ["pending", "active"] },
    attributes: ["appId", "shopId", "generation", "reportManagers"],
    transaction, ...(transaction && { lock: transaction.LOCK.UPDATE }),
  });
}

async function permission(staff) {
  if (staff.owner) return "owner";
  const row = await installation(staff);
  return row?.reportManagers.find((member) => member.subject === staff.subject)?.status || "viewer";
}

async function manage(staff, { action, subject } = {}) {
  if (action !== "request" && !staff.owner) throw httpError(403, "Only the store owner can manage report permissions.");
  return db.sequelize.transaction(async (transaction) => {
    const row = await installation(staff, transaction);
    if (!row) {
      if (!action) return [];
      throw httpError(409, "Connect this store before managing report permissions.");
    }
    const members = row.reportManagers;
    if (!action) return members;
    if (action === "request") {
      if (staff.owner || !staff.email) throw httpError(400, "Verify your Shopify account email, then reopen the app to request access.");
      if (!members.some((member) => member.subject === staff.subject)) {
        await row.update({ reportManagers: [...members, { subject: staff.subject, email: staff.email, status: "requested" }] }, { transaction });
      }
      return { requested: true };
    }
    if (!members.some((member) => member.subject === subject)) throw httpError(404, "This staff request is no longer available.");
    let updated;
    if (action === "approve") updated = members.map((member) => member.subject === subject ? { ...member, status: "manager" } : member);
    else if (action === "remove") updated = members.filter((member) => member.subject !== subject);
    else throw httpError(400, "Choose a report permission.");
    await row.update({ reportManagers: updated }, { transaction });
    return updated;
  });
}

module.exports = { manage, permission };
