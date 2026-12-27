// LiteraSift 5.0: persisted job leases (spec 16, "persist scheduler leases to prevent duplicate workers").
// One small object per job at system/leases/<name>.json, changed only with an etag condition, so two server processes sharing one store can never both
// hold the same job. The holder is this process (INSTANCE, random per start). A lease expires on its own (ttl), is renewed by every call of the job,
// and is released when the server stops cleanly, so a restart does not wait for the old lease. The same record keeps the job's health: when it last
// started, finished and succeeded, how long it took, its last error and how many runs in a row failed. No secret or personal data is stored.

export const LEASE_PREFIX = "system/leases/";
export const INSTANCE = (globalThis.crypto?.randomUUID?.() || String(Math.random()).slice(2)) + "";
export const JOBS = {
  "pubmed-scheduler":{ label:"PubMed scheduler (scheduled pulls, retries, look-back)", ttlMs:10 * 60000 },
  "continuous-discovery":{ label:"Continuous discovery", ttlMs:5 * 60000 },
  "evidence":{ label:"Evidence and full-text retrieval", ttlMs:10 * 60000 },
  "synchrony":{ label:"Synchrony automation", ttlMs:5 * 60000 },
  "intel-agents":{ label:"Intelligence agents (4.0)", ttlMs:10 * 60000 },
  "backup":{ label:"Database backup", ttlMs:30 * 60000 },
  "audit-verify":{ label:"Audit chain verification", ttlMs:30 * 60000 },
  "library-mirror":{ label:"Library folder copy", ttlMs:30 * 60000 },
};
const keyOf = name => LEASE_PREFIX + String(name).replace(/[^a-z0-9-]/gi, "") + ".json";
const iso = ms => new Date(ms).toISOString();
async function read(bucket, name) {
  const obj = await bucket.get(keyOf(name));
  if (!obj) return { obj:null, cur:null };
  try { return { obj, cur:JSON.parse(await obj.text()) }; } catch { return { obj, cur:null }; }
}
const put = (bucket, name, rec, obj) => bucket.put(keyOf(name), JSON.stringify(rec), { onlyIf:obj ? { etagMatches:obj.etag } : { etagDoesNotMatch:"*" }, httpMetadata:{ contentType:"application/json" } });
const heldByOther = (cur, owner, now) => Boolean(cur && cur.owner && cur.owner !== owner && !cur.released && Date.parse(cur.expiresAt || 0) > now);

// Take or renew the lease. Answers { ok:true, lease } or { ok:false, heldBy, expiresAt } (another process holds it) or { ok:false, contended:true }.
export async function acquire(bucket, name, { owner = INSTANCE, ttlMs = JOBS[name]?.ttlMs || 300000, now = Date.now() } = {}) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { obj, cur } = await read(bucket, name);
    if (heldByOther(cur, owner, now)) return { ok:false, heldBy:cur.owner, expiresAt:cur.expiresAt, lease:cur };
    const mine = Boolean(cur && cur.owner === owner && !cur.released);
    const rec = { ...(cur || {}), name, owner, acquiredAt:mine ? cur.acquiredAt : iso(now), renewedAt:iso(now), expiresAt:iso(now + ttlMs), released:false,
      lastStartedAt:iso(now), takeovers:(cur?.takeovers || 0) + (cur && cur.owner && cur.owner !== owner && !cur.released ? 1 : 0) };
    if (await put(bucket, name, rec, obj)) return { ok:true, lease:rec };
  }
  return { ok:false, contended:true };
}
// Record how a run of the job ended. Only the holder writes; a lost lease is reported, not overwritten.
export async function finish(bucket, name, { owner = INSTANCE, ok = true, error = "", startedAt = null, now = Date.now(), detail = null } = {}) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { obj, cur } = await read(bucket, name);
    if (!cur || cur.owner !== owner) return { ok:false, lost:true };
    const rec = { ...cur, lastFinishedAt:iso(now), lastDurationMs:startedAt != null ? Math.max(0, now - startedAt) : null, ...(ok ? { lastSuccessAt:iso(now), lastError:"", failuresInRow:0 } : { lastError:String(error || "failed").slice(0, 300), lastErrorAt:iso(now), failuresInRow:(cur.failuresInRow || 0) + 1 }), ...(detail ? { detail } : {}) };
    if (await put(bucket, name, rec, obj)) return { ok:true, lease:rec };
  }
  return { ok:false, contended:true };
}
// Give the lease up (clean stop), keeping its history.
export async function release(bucket, name, { owner = INSTANCE, now = Date.now() } = {}) {
  const { obj, cur } = await read(bucket, name);
  if (!cur || cur.owner !== owner || cur.released) return false;
  return Boolean(await put(bucket, name, { ...cur, released:true, releasedAt:iso(now), expiresAt:iso(now) }, obj));
}
export async function releaseAll(bucket, { owner = INSTANCE } = {}) {
  let n = 0; for (const name of Object.keys(JOBS)) if (await release(bucket, name, { owner }).catch(() => false)) n++;
  return n;
}
// Every job's lease and health, for Background Tasks. state: "running" (held and not expired), "idle", "never run".
export async function listLeases(bucket, { now = Date.now(), owner = INSTANCE } = {}) {
  const out = [];
  for (const [name, job] of Object.entries(JOBS)) {
    const { cur } = await read(bucket, name).catch(() => ({ cur:null }));
    const held = Boolean(cur && !cur.released && Date.parse(cur.expiresAt || 0) > now);
    out.push({ name, label:job.label, state:!cur ? "never run" : held ? "held" : "idle", heldByThisServer:Boolean(held && cur.owner === owner), expiresAt:held ? cur.expiresAt : null,
      lastStartedAt:cur?.lastStartedAt || null, lastFinishedAt:cur?.lastFinishedAt || null, lastSuccessAt:cur?.lastSuccessAt || null, lastDurationMs:cur?.lastDurationMs ?? null,
      lastError:cur?.lastError || "", lastErrorAt:cur?.lastErrorAt || null, failuresInRow:cur?.failuresInRow || 0, takeovers:cur?.takeovers || 0, detail:cur?.detail || null });
  }
  return out;
}
