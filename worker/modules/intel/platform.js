// LiteraSift 4.0 Stable: platform checks added to the existing go-live check (Settings, Safety and go-live).
// Each line is { area, label, status: ok | warn | fail, detail, fix }, the same shape as the go-live check's own lines, so the page shows them as it is.
// Pure: every input is passed in. Nothing here reads a secret's value; only whether it is set and how long it is.
import { boundaryReport, onboarding } from "../org.js";

export const PLATFORM_VERSION = "platform/1";
const MB = 1048576, GB = 1073741824;
// The state document is read and written whole on every save. Measured in the build container (bench/perf-baseline.mjs, 13 Dec 2026):
// 22 MB at 20,000 articles took 280 ms a save and 481 ms for /api/state. The thresholds leave room before saves become slow.
export const STATE_LIMITS = { warnBytes:30 * MB, failBytes:80 * MB };

export function platformChecks({ env = {}, state = {}, stateBytes = null, host = null, jobs = [], registry = null, rehearsal = null, now = Date.now() }) {
  const out = [], add = (area, label, status, detail = "", fix = "") => out.push({ area, label, status, detail, fix });

  // Security: secrets are set and strong enough. Values are never read out.
  const token = String(env.RUN_TOKEN || "");
  add("Security", "Service token", token.length >= 32 ? "ok" : token ? "fail" : "fail", token ? token.length + " characters" : "not set", token.length >= 32 ? "" : "Set RUN_TOKEN on the host to a random value of at least 32 characters (see the runbook).");
  add("Security", "Audit anchor key", String(env.AUDIT_ANCHOR_KEY || "").length >= 32 ? "ok" : "warn", env.AUDIT_ANCHOR_KEY ? "set" : "not set", String(env.AUDIT_ANCHOR_KEY || "").length >= 32 ? "" : "Without it the daily audit anchor cannot be signed. Set AUDIT_ANCHOR_KEY on the host.");
  const gw = state.settings?.ai?.gateway;
  if (gw) add("Security", "AI providers recorded", "ok", (gw.providers || []).length + " approved", "");

  // Capacity of the one state document.
  if (Number.isFinite(stateBytes)) {
    const mb = Math.round(stateBytes / MB * 10) / 10;
    add("Capacity", "Size of the main data document", stateBytes >= STATE_LIMITS.failBytes ? "fail" : stateBytes >= STATE_LIMITS.warnBytes ? "warn" : "ok", mb + " MB, " + Object.keys(state.articles || {}).length + " articles",
      stateBytes >= STATE_LIMITS.warnBytes ? "Every save reads and writes this document whole. Archive closed years or plan the move to per-record storage before it grows further." : "");
  }

  // The host, as the Node server reports it.
  if (host) {
    const major = Number(String(host.node || "").replace(/^v/, "").split(".")[0]);
    add("Host", "Node.js version", major >= 20 ? "ok" : "warn", host.node || "unknown", major >= 20 ? "" : "Node 20 or later is expected.");
    if (Number.isFinite(host.diskFreeBytes)) add("Host", "Free disk space", host.diskFreeBytes < GB / 2 ? "fail" : host.diskFreeBytes < 2 * GB ? "warn" : "ok", (Math.round(host.diskFreeBytes / GB * 10) / 10) + " GB free", host.diskFreeBytes < 2 * GB ? "Backups (14 days) and article files need room. Free space or enlarge the disk." : "");
    if (Number.isFinite(host.memFreeBytes) && Number.isFinite(host.memTotalBytes)) add("Host", "Memory", host.memFreeBytes < 256 * MB ? "warn" : "ok", Math.round(host.memFreeBytes / MB) + " MB free of " + Math.round(host.memTotalBytes / MB) + " MB", host.memFreeBytes < 256 * MB ? "Little memory left; large pulls and PDF reading may slow down." : "");
    if (host.store) add("Host", "Data store", host.store === "sqlite" ? "ok" : "warn", host.store === "sqlite" ? "SQLite (transactional, backed up daily)" : "file store", host.store === "sqlite" ? "" : "Run server/store-admin.mjs migrate so backups and restore tests run inside the app.");
  }

  // Disaster recovery: the backups and restore test are in the go-live check already; this adds the full restore rehearsal.
  const rAge = rehearsal?.at ? Math.floor((now - Date.parse(rehearsal.at)) / 864e5) : null;
  add("Safety", "Full restore rehearsal", rehearsal ? (rehearsal.ok === false ? "fail" : rAge > 35 ? "warn" : "ok") : "warn", rehearsal ? (rehearsal.ok === false ? "failed " : "passed ") + String(rehearsal.at || "").slice(0, 10) : "never run", rehearsal?.ok !== false && rAge !== null && rAge <= 35 ? "" : "Run the restore rehearsal in Settings at least once a month.");

  // Intelligence: failed agent jobs in the last day.
  const dayAgo = now - 864e5, failed = jobs.filter(j => (j.status === "failed" || j.status === "dead") && Date.parse(j.updatedAt || j.finishedAt || j.createdAt || 0) >= dayAgo);
  add("Intelligence", "Agent jobs in the last day", failed.length ? "warn" : "ok", failed.length ? failed.length + " failed" : "none failed", failed.length ? "Open Agent findings to see which agent failed and why. A failed agent changes nothing." : "");

  // Organisations: the boundary check, if any organisation is recorded.
  if (registry?.organisations?.length) {
    const b = boundaryReport(state, registry), fails = b.checks.filter(c => c.severity === "fail"), warns = b.checks.filter(c => c.severity === "warn");
    add("Organisations", "Organisation boundaries", fails.length ? "fail" : warns.length ? "warn" : "ok", b.organisations + " organisation" + (b.organisations === 1 ? "" : "s") + (fails.length ? ", " + fails.map(c => c.text.toLowerCase()).join("; ") : warns.length ? ", " + warns.length + " to settle" : ", no crossings"), fails.length || warns.length ? "See the organisation check for names." : "");
  }

  // Onboarding: one line for each client that cannot run end to end yet.
  for (const c of state.clients || []) {
    const ob = onboarding(state, c);
    if (ob && !ob.ready) add("Clients", "Client setup: " + c.name, "warn", ob.lines.filter(l => l.status === "fail").map(l => l.label.toLowerCase()).join(", ") + " missing", ob.lines.find(l => l.status === "fail")?.fix || "");
  }
  return out;
}
