const { currentRequest } = require("./securityRequestAudit");

const counters = {
  ssrf_blocked_total: 0,
  private_target_allowed_total: 0,
  metadata_blocked_total: 0,
};

function incrementSecurityCounter(name) {
  if (!Object.prototype.hasOwnProperty.call(counters, name)) {
    counters[name] = 0;
  }

  counters[name] += 1;
}

function getSecurityCounters() {
  return { ...counters };
}

const blockWindows = new Map();
const WINDOW_MS = 10 * 60 * 1000;

function repeatedBlock(event, now) {
  if (!["metadata_endpoint", "private_network"].includes(event.reason)) return;
  const actor = event.teamId ? `team:${event.teamId}` : event.userId && `user:${event.userId}`;
  if (!actor) return;
  let window = blockWindows.get(actor);
  if (!window || now - window.start >= WINDOW_MS) {
    blockWindows.delete(actor);
    if (blockWindows.size >= 1024) blockWindows.delete(blockWindows.keys().next().value);
    window = { start: now, count: 0 };
    blockWindows.set(actor, window);
  }
  window.count += 1;
  if (window.count === 3) {
    console.warn(JSON.stringify({ // oxlint-disable-line no-console
      event: "repeated_outbound_block", timestamp: event.timestamp, requestId: event.requestId,
      userId: event.userId, teamId: event.teamId, count: window.count, windowMs: WINDOW_MS,
    }));
  }
}

function logOutboundSecurityEvent(payload) {
  const logPayload = {
    event: "outbound_security_policy",
    timestamp: new Date().toISOString(),
    ...payload,
    targetUrl: undefined,
    requestId: currentRequest()?.requestId,
    userId: payload.userId || currentRequest()?.userId || null,
    teamId: payload.teamId || currentRequest()?.teamId || null,
  };

  // Keep logs structured so they can be ingested in log pipelines.
  console.warn(JSON.stringify(logPayload)); // oxlint-disable-line no-console
  repeatedBlock(logPayload, Date.now());
}

module.exports = {
  incrementSecurityCounter,
  getSecurityCounters,
  logOutboundSecurityEvent,
};
