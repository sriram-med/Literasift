// LiteraSift 4.0 Alpha: agent orchestration (Module A item 1, Module L items 91, 93, 96).
//
// One engine runs the background intelligence agents. Agents never talk to each other and never write the main state document:
//   - an agent is a declared function with explicit permissions (what it may read, which actions it may propose), execution limits
//     (items, time, model calls) and a retry policy;
//   - each run is a durable job (intel/jobs.json) with an idempotency key, a lease so two processes cannot run it at once, attempts with
//     backoff, and a dead state after the last attempt;
//   - what an agent produces is a finding (something a person should know) or a proposal (an action it suggests). Findings carry evidence.
//     Proposals wait for a manager's approval; only actions marked safe and listed in settings.intel.autoApprove can skip it, and actions
//     marked consequential never can;
//   - everything that happens is a structured event in an append-only daily log (intel/events/YYYY-MM-DD.ndjson).
// Storage is the object bucket with compare-and-swap writes, so this module runs the same on the file store, SQLite and in tests.

export const ORCH_VERSION = "orchestrator/1";
export const KEYS = { jobs:"intel/jobs.json", findings:"intel/findings.json", proposals:"intel/proposals.json", eventDay:d => "intel/events/" + d + ".ndjson", article:pmid => "intel/articles/" + encodeURIComponent(pmid) + ".json", topics:"intel/topics.json" };
const MAX_JOBS = 300, MAX_FINDINGS = 3000, MAX_PROPOSALS = 1000;
export const JOB_STATES = ["queued", "running", "succeeded", "failed", "dead", "skipped"];
export const DEFAULT_LIMITS = { maxItems:500, maxMs:20000, maxModelCalls:0, maxAttempts:3, leaseMs:120000, backoffMs:60000 };

// ---- storage helpers ----
async function readJson(bucket, key, fallback) {
  const o = await bucket.get(key); if (!o) return { value:fallback, etag:null };
  try { return { value:JSON.parse(await o.text()), etag:o.etag || null }; } catch { return { value:fallback, etag:o.etag || null }; }
}
// Read-modify-write with compare-and-swap; the update function may return false to write nothing.
export async function update(bucket, key, fallback, fn) {
  for (let attempt = 0; attempt < 25; attempt++) {
    if (attempt) await new Promise(r => setTimeout(r, Math.random() * Math.min(5 * attempt, 50)));
    const { value, etag } = await readJson(bucket, key, structuredClone(fallback));
    const result = await fn(value);
    if (result === false) return value;
    const put = await bucket.put(key, JSON.stringify(value), { onlyIf:etag ? { etagMatches:etag } : { etagDoesNotMatch:"*" }, httpMetadata:{ contentType:"application/json" } }).catch(() => null);
    if (put) return value;
  }
  throw new Error("Storage is busy; " + key + " was not updated.");
}
export async function appendEvents(bucket, events) {
  if (!events.length) return;
  const byDay = new Map(); for (const e of events) { const k = KEYS.eventDay(e.at.slice(0, 10)); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(e); }
  for (const [key, items] of byDay) {
    for (let attempt = 0; attempt < 30; attempt++) {
      if (attempt) await new Promise(r => setTimeout(r, Math.random() * Math.min(5 * attempt, 40)));
      const o = await bucket.get(key), text = o ? await o.text() : "";
      const ok = await bucket.put(key, text + items.map(e => JSON.stringify(e)).join("\n") + "\n", { onlyIf:o ? { etagMatches:o.etag } : { etagDoesNotMatch:"*" }, httpMetadata:{ contentType:"application/x-ndjson" } }).catch(() => null);
      if (ok) break;
    }
  }
}
export async function readEvents(bucket, { days = 2, until = new Date(), limit = 500, type = "", agent = "" } = {}) {
  const out = [];
  for (let i = 0; i < Math.max(1, Math.min(31, days)); i++) {
    const o = await bucket.get(KEYS.eventDay(new Date(until.getTime() - i * 864e5).toISOString().slice(0, 10))); if (!o) continue;
    for (const line of (await o.text()).split("\n")) { if (!line) continue; try { const e = JSON.parse(line); if ((!type || e.type === type) && (!agent || e.agent === agent)) out.push(e); } catch { /* skip a damaged line */ } }
  }
  return out.sort((a, b) => a.at < b.at ? 1 : -1).slice(0, limit);
}
const ev = (type, fields) => ({ at:new Date().toISOString(), type, ...fields });
const hash = s => { let h = 2166136261; for (const c of String(s)) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };

// ---- the action catalogue: what a proposal may ask for. "safe" = idempotent and removes nothing; "consequential" = changes a medical or
// regulatory record. Execution goes through an existing route, as the approving manager, so the approver's own permissions apply. ----
export const ACTIONS = {
  "evidence.retry": { label:"Retry missing evidence for a pull", safe:true, consequential:false, route:"/api/evidence-retry", params:["runId"] },
  "run.repair":     { label:"Re-run unreconciled windows of a pull and fetch missing records", safe:true, consequential:false, route:"/api/run-repair", params:["runId"] },
  "article.extract":{ label:"Build the clinical graph for an article", safe:true, consequential:false, internal:true, params:["pmid"] },
  "review.attention":{ label:"Ask a reviewer to look at a record", safe:false, consequential:false, internal:true, params:["subject"] },
  // 4.0 RC: moves one screening item to the suggested person through the existing reassignment endpoint (which needs a reason and an
  // active receiver, and audits the move). Never safe for advance approval: a manager approves each one.
  "assign.reassign":{ label:"Move a screening item to someone with room", safe:false, consequential:false, route:"/api/reassign", params:["ids", "to", "reason"] },
};

// ---- the registry ----
// agent: { id, label, description, reads:[...], actions:[...], limits:{...}, everyMinutes, run:async (ctx) => { findings, proposals, items } }
export function registry(agents) {
  const map = new Map();
  for (const a of agents) {
    if (!a.id || typeof a.run !== "function") throw new Error("An agent needs an id and a run function.");
    for (const act of a.actions || []) if (!ACTIONS[act]) throw new Error("Agent " + a.id + " declares an unknown action " + act);
    map.set(a.id, { reads:[], actions:[], everyMinutes:60, ...a, limits:{ ...DEFAULT_LIMITS, ...(a.limits || {}) } });
  }
  return map;
}
export const describeAgent = a => ({ id:a.id, label:a.label, description:a.description, reads:a.reads, actions:a.actions.map(x => ({ id:x, ...ACTIONS[x], route:undefined })), limits:a.limits, everyMinutes:a.everyMinutes, model:a.limits.maxModelCalls > 0 ? "may call an approved model" : "deterministic, no model calls" });

// ---- jobs ----
// Enqueue is idempotent on (agent, key): a queued or running job with the same key is returned instead of a new one.
export async function enqueue(bucket, agent, { key = "", trigger = "manual", by = "", input = {} } = {}) {
  let job = null, created = false;
  await update(bucket, KEYS.jobs, { jobs:[] }, data => {
    const idem = agent.id + ":" + (key || hash(JSON.stringify(input)));
    const open = data.jobs.find(j => j.idem === idem && (j.status === "queued" || j.status === "running"));
    if (open) { job = open; return false; }
    job = { id:"job_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), agent:agent.id, idem, trigger, by, input, status:"queued", attempts:0, maxAttempts:agent.limits.maxAttempts,
      createdAt:new Date().toISOString(), nextAttemptAt:null, leaseBy:null, leaseUntil:null, usage:null, error:null, findings:0, proposals:0 };
    data.jobs.unshift(job); data.jobs = data.jobs.slice(0, MAX_JOBS); created = true;
  });
  if (created) await appendEvents(bucket, [ev("job.queued", { job:job.id, agent:agent.id, trigger, by })]);
  return { job, created };
}
async function claim(bucket, jobId, worker, leaseMs) {
  let claimed = null;
  await update(bucket, KEYS.jobs, { jobs:[] }, data => {
    const j = data.jobs.find(x => x.id === jobId), now = Date.now();
    if (!j) return false;
    const leaseLive = j.status === "running" && j.leaseUntil && Date.parse(j.leaseUntil) > now;
    if (leaseLive || !["queued", "running", "failed"].includes(j.status) || (j.nextAttemptAt && Date.parse(j.nextAttemptAt) > now)) return false;
    Object.assign(j, { status:"running", attempts:j.attempts + 1, leaseBy:worker, leaseUntil:new Date(now + leaseMs).toISOString(), startedAt:new Date(now).toISOString(), error:null });
    claimed = { ...j };
  });
  return claimed;
}
async function finish(bucket, jobId, patch) {
  let out = null;
  await update(bucket, KEYS.jobs, { jobs:[] }, data => { const j = data.jobs.find(x => x.id === jobId); if (!j) return false; Object.assign(j, patch, { leaseBy:null, leaseUntil:null, finishedAt:new Date().toISOString() }); out = { ...j }; });
  return out;
}

// ---- findings ----
// The agent's whole current view replaces its earlier one: a finding raised again keeps its first-seen time and count; one no longer raised
// is resolved (kept for the record). A finding a manager dismissed stays dismissed while it keeps being raised.
export async function reconcileFindings(bucket, agentId, raised, scope = null) {
  const now = new Date().toISOString(), events = [];
  await update(bucket, KEYS.findings, { findings:[] }, data => {
    const seen = new Set();
    for (const f of raised) {
      const id = "f_" + hash(agentId + "|" + f.kind + "|" + (f.subject?.type || "") + "|" + (f.subject?.id || "") + "|" + (f.fingerprint || ""));
      seen.add(id);
      const old = data.findings.find(x => x.id === id);
      if (old) { Object.assign(old, { ...f, id, agent:agentId, lastSeen:now, occurrences:(old.occurrences || 1) + 1, status:old.status === "dismissed" ? "dismissed" : "open", firstSeen:old.firstSeen }); if (old.resolvedAt) { delete old.resolvedAt; events.push(ev("finding.reopened", { agent:agentId, finding:id, kind:f.kind })); } }
      else { data.findings.unshift({ ...f, id, agent:agentId, status:"open", firstSeen:now, lastSeen:now, occurrences:1 }); events.push(ev("finding.raised", { agent:agentId, finding:id, kind:f.kind, severity:f.severity, subject:f.subject || null })); }
    }
    for (const f of data.findings) if (f.agent === agentId && f.status === "open" && !seen.has(f.id) && (!scope || scope(f))) { f.status = "resolved"; f.resolvedAt = now; events.push(ev("finding.resolved", { agent:agentId, finding:f.id, kind:f.kind })); }
    data.findings = data.findings.slice(0, MAX_FINDINGS);
  });
  await appendEvents(bucket, events);
  return { raised:raised.length, events:events.length };
}
export async function setFindingStatus(bucket, id, status, by, note = "") {
  if (!["open", "dismissed"].includes(status)) throw Object.assign(new Error("A finding can be dismissed or reopened."), { status:400 });
  let found = null;
  await update(bucket, KEYS.findings, { findings:[] }, data => { const f = data.findings.find(x => x.id === id); if (!f) return false; Object.assign(f, { status, decidedBy:by, decidedAt:new Date().toISOString(), note:String(note).slice(0, 500) }); found = { ...f }; });
  if (!found) throw Object.assign(new Error("Finding not found."), { status:404 });
  await appendEvents(bucket, [ev("finding." + (status === "dismissed" ? "dismissed" : "reopened"), { finding:id, by, note:String(note).slice(0, 200) })]);
  return found;
}

// ---- proposals ----
export async function propose(bucket, agent, list, { autoApprove = [] } = {}) {
  const events = [], made = [];
  for (const p of list) if (!agent.actions.includes(p.action)) { events.push(ev("permission.denied", { agent:agent.id, action:p.action, reason:"not among the agent's declared actions" })); }
  const allowed = list.filter(p => agent.actions.includes(p.action));
  await update(bucket, KEYS.proposals, { proposals:[] }, data => {
    for (const p of allowed) {
      const action = ACTIONS[p.action], params = Object.fromEntries((action.params || []).map(k => [k, p.params?.[k]]));
      const id = "p_" + hash(agent.id + "|" + p.action + "|" + JSON.stringify(params));
      const open = data.proposals.find(x => x.id === id && ["proposed", "approved"].includes(x.status));
      if (open) { open.lastProposedAt = new Date().toISOString(); continue; }
      const auto = action.safe && !action.consequential && autoApprove.includes(p.action);
      const rec = { id, agent:agent.id, action:p.action, label:action.label, params, reason:String(p.reason || "").slice(0, 500), evidence:(p.evidence || []).slice(0, 5), consequential:action.consequential, safe:action.safe,
        status:auto ? "approved" : "proposed", createdAt:new Date().toISOString(), decidedBy:auto ? "policy:autoApprove" : null, decidedAt:auto ? new Date().toISOString() : null, result:null };
      data.proposals.unshift(rec); made.push(rec);
      events.push(ev("proposal.created", { agent:agent.id, proposal:id, action:p.action, auto }));
    }
    data.proposals = data.proposals.slice(0, MAX_PROPOSALS);
  });
  await appendEvents(bucket, events);
  return made;
}
// A manager approves or rejects. Approval runs the action at once through execute(action, params, by); a failure is recorded, not retried here.
export async function decideProposal(bucket, id, decision, by, execute) {
  if (!["approve", "reject"].includes(decision)) throw Object.assign(new Error("Approve or reject."), { status:400 });
  let rec = null;
  await update(bucket, KEYS.proposals, { proposals:[] }, data => {
    const p = data.proposals.find(x => x.id === id); if (!p) return false;
    if (p.status !== "proposed") { rec = { ...p, unchanged:true }; return false; }
    Object.assign(p, { status:decision === "approve" ? "approved" : "rejected", decidedBy:by, decidedAt:new Date().toISOString() }); rec = { ...p };
  });
  if (!rec) throw Object.assign(new Error("Proposal not found."), { status:404 });
  if (rec.unchanged) throw Object.assign(new Error("This proposal was already " + rec.status + "."), { status:409 });
  await appendEvents(bucket, [ev("proposal." + (decision === "approve" ? "approved" : "rejected"), { proposal:id, action:rec.action, by })]);
  if (decision === "approve") return runApproved(bucket, rec, by, execute);
  return rec;
}
export async function runApproved(bucket, rec, by, execute) {
  let result;
  try { result = { ok:true, ...(await execute(rec.action, rec.params, by)) }; }
  catch (error) { result = { ok:false, error:String(error.message || error).slice(0, 300) }; }
  let out = null;
  await update(bucket, KEYS.proposals, { proposals:[] }, data => { const p = data.proposals.find(x => x.id === rec.id); if (!p) return false; Object.assign(p, { status:result.ok ? "executed" : "failed", result, executedAt:new Date().toISOString() }); out = { ...p }; });
  await appendEvents(bucket, [ev(result.ok ? "proposal.executed" : "proposal.failed", { proposal:rec.id, action:rec.action, by, error:result.error || null })]);
  return out;
}

// ---- running a job ----
// ctx is passed to the agent: { state, deps, limits, budget, input, now }. The agent returns { findings, proposals, items, scope }.
// budget.take(n) counts work items against maxItems and the clock against maxMs, and answers false at the limit: the agent stops and its
// partial result is kept, so a large backlog is worked through over several runs. budget.model() counts model calls and throws past the limit.
export class LimitReached extends Error { constructor(what) { super("Execution limit reached: " + what); this.limit = what; } }
export async function runJob(bucket, agent, job, ctx, { worker = "worker", autoApprove = [] } = {}) {
  const claimed = await claim(bucket, job.id, worker, agent.limits.leaseMs);
  if (!claimed) return { skipped:true, reason:"not claimable (another worker holds it, or it is waiting for its next attempt)" };
  await appendEvents(bucket, [ev("job.started", { job:job.id, agent:agent.id, attempt:claimed.attempts })]);
  const started = Date.now(), usage = { items:0, modelCalls:0, ms:0, limit:null };
  const budget = {
    // false once the item or time limit is reached: the agent stops there and returns what it has.
    take(n = 1) {
      if (usage.limit) return false;
      if (usage.items + n > agent.limits.maxItems) { usage.limit = "items"; return false; }
      if (Date.now() - started > agent.limits.maxMs) { usage.limit = "time"; return false; }
      usage.items += n; return true;
    },
    // A model call over the limit is refused outright (an exception), so nothing is spent past it.
    model() { if (usage.modelCalls + 1 > agent.limits.maxModelCalls) { usage.limit = "model calls"; throw new LimitReached("model calls"); } usage.modelCalls++; },
    left() { return usage.limit ? 0 : Math.max(0, agent.limits.maxItems - usage.items); },
  };
  let out = { findings:[], proposals:[] }, error = null;
  try { out = (await agent.run({ ...ctx, budget, limits:agent.limits, input:claimed.input })) || out; }
  catch (e) { error = e; }
  usage.ms = Date.now() - started;
  if (error) {
    const dead = claimed.attempts >= claimed.maxAttempts;
    const patch = { status:dead ? "dead" : "failed", error:String(error.message || error).slice(0, 400), usage, nextAttemptAt:dead ? null : new Date(Date.now() + agent.limits.backoffMs * 2 ** (claimed.attempts - 1)).toISOString() };
    const fin = await finish(bucket, job.id, patch);
    await appendEvents(bucket, [ev(dead ? "job.dead" : "job.failed", { job:job.id, agent:agent.id, attempt:claimed.attempts, error:patch.error })]);
    return { job:fin, error:patch.error };
  }
  const findings = out.findings || [], proposals = out.proposals || [];
  await reconcileFindings(bucket, agent.id, findings, usage.limit ? () => false : out.scope || null);
  const made = await propose(bucket, agent, proposals, { autoApprove });
  const fin = await finish(bucket, job.id, { status:"succeeded", usage, findings:findings.length, proposals:made.length, summary:out.summary || null });
  const events = [ev("job.succeeded", { job:job.id, agent:agent.id, usage, findings:findings.length, proposals:made.length })];
  if (usage.limit) events.push(ev("limit.reached", { job:job.id, agent:agent.id, limit:usage.limit }));
  await appendEvents(bucket, events);
  return { job:fin, findings:findings.length, proposals:made, autoApproved:made.filter(p => p.status === "approved") };
}

// Due agents for a tick: enabled, and the last succeeded or running job older than the agent's interval.
export function dueAgents(agents, jobs, { now = Date.now(), enabled = () => true } = {}) {
  return [...agents.values()].filter(a => enabled(a.id)).filter(a => {
    const last = jobs.find(j => j.agent === a.id && j.trigger === "tick");
    if (!last) return true;
    if (last.status === "queued" || last.status === "running") return false;
    if (last.status === "failed" && last.nextAttemptAt) return Date.parse(last.nextAttemptAt) <= now;
    return now - Date.parse(last.createdAt) >= a.everyMinutes * 60000;
  });
}
export async function listJobs(bucket) { return (await readJson(bucket, KEYS.jobs, { jobs:[] })).value.jobs; }
export async function listFindings(bucket) { return (await readJson(bucket, KEYS.findings, { findings:[] })).value.findings; }
export async function listProposals(bucket) { return (await readJson(bucket, KEYS.proposals, { proposals:[] })).value.proposals; }
export { readJson };
