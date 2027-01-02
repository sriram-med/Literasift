// Swift Search & Pull (flag "swift_engine"). The pull itself stays where it was (worker/index.js: execute, runImport, processWindow, reconcileRun).
// This module holds the small, testable parts that make it faster without changing what is found: lanes, one shared answer for identical searches,
// one shared download per PMID, the rule for reusing a stored citation, the reconciliation calendar and the controls of a running pull.
//
// Two rules hold everywhere: a shared or cached answer only ever saves a repeated download, and the final comparison with PubMed is always asked afresh.

// Runs fn over the items, a few at a time. Items that share a key (the same molecule) never run side by side. One failure does not stop the others.
export async function runLanes(items, lanes, fn, { keyOf = null, before = null } = {}) {
  const left = items.map((item, i) => ({ item, i })), out = new Array(items.length), busy = new Set(), idle = [];
  const wake = () => { while (idle.length) idle.shift()(); };
  const take = () => { const at = keyOf ? left.findIndex(x => !busy.has(keyOf(x.item))) : left.length ? 0 : -1; return at < 0 ? null : left.splice(at, 1)[0]; };
  const lane = async () => {
    for (;;) {
      if (before && left.length && (await before()) === false) return;
      const next = take();
      if (!next) { if (!left.length) return; await new Promise(ok => idle.push(ok)); continue; }
      const key = keyOf?.(next.item); if (keyOf) busy.add(key);
      try { out[next.i] = { ok:true, value:await fn(next.item, next.i) }; } catch (error) { out[next.i] = { ok:false, error }; }
      if (keyOf) busy.delete(key); wake();
    }
  };
  await Promise.all(Array.from({ length:Math.max(1, Math.min(lanes, items.length)) }, lane)); wake();
  return out;
}

// Identical questions asked at the same moment, or within a short time, get one answer. since: a pull never uses an answer older than itself. fresh:true always asks again (used by every verification).
export function createShare({ ttlMs = 120000, max = 400, now = () => Date.now() } = {}) {
  const held = new Map(), st = { hits:0, asked:0 };
  return {
    stats:() => ({ ...st, size:held.size }), clear() { held.clear(); },
    async get(key, ask, { fresh = false, since = 0 } = {}) {
      const hit = held.get(key);
      if (!fresh && hit && (hit.pending || (now() - hit.at < ttlMs && hit.at >= since))) { st.hits++; return hit.promise; }
      st.asked++;
      const entry = { at:now(), pending:true, promise:null };
      entry.promise = Promise.resolve().then(ask).then(v => { entry.pending = false; entry.at = now(); return v; }, error => { if (held.get(key) === entry) held.delete(key); throw error; });
      held.delete(key); held.set(key, entry); while (held.size > max) held.delete(held.keys().next().value);
      return entry.promise;
    },
  };
}

// Citations being downloaded now or downloaded in the last minutes, by PMID, so two molecules or two clients that need the same article fetch it once.
export function createCitationPool({ ttlMs = 600000, max = 2000, now = () => Date.now() } = {}) {
  const held = new Map(), st = { shared:0, fetched:0 };
  const live = id => { const x = held.get(id); return x && (x.pending || now() - x.at < ttlMs) ? x : null; };
  return {
    stats:() => ({ ...st, size:held.size }), clear() { held.clear(); },
    // Splits the PMIDs into those someone else already has (or is fetching) and those to fetch. A claimed PMID must be settled or released.
    claim(ids) {
      const shared = [], mine = [];
      for (const id of ids) { const x = live(id); if (x) { shared.push({ id, promise:x.promise }); st.shared++; continue; }
        const e = { at:now(), pending:true }; e.promise = new Promise(ok => { e.done = ok; }); held.delete(id); held.set(id, e); mine.push(id); st.fetched++; }
      return { shared, mine };
    },
    settle(id, value) { const x = held.get(id); if (!x?.pending) return; x.pending = false; x.at = now(); x.done(value); if (!value) held.delete(id);
      if (held.size > max) for (const [k, v] of held) { if (held.size <= max) break; if (!v.pending) held.delete(k); } },
  };
}

// A stored citation is used again, instead of downloaded again, when its title and its original PubMed XML are held and it was read in the last days.
// It is never proof that a search is complete: that is always a fresh list from PubMed.
export const CITATION_FRESH_DAYS = 7;
export function reusableCitation(a, { now = Date.now(), days = CITATION_FRESH_DAYS } = {}) {
  if (!a?.title || !a.evidence?.efetch?.key || a.citationXmlStatus) return false;
  const read = Date.parse(a.evidence.efetch.retrievedAt || a.abstractCheckedAt || 0);
  return Number.isFinite(read) && read > 0 && now - read < days * 864e5;
}

export const chunksOf = (list, n) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };

// The reconciliation calendar. Every night the last 7 days are compared PMID by PMID; the first run of a week, month or quarter reaches back 14, 30 or 90.
// A longer comparison contains the shorter ones, and it is only marked done when it finished without a remainder.
export const RECON_TIERS = [["quarter", 90], ["month", 30], ["week", 14], ["night", 7]];
export function reconPeriods(dayIso) {
  const d = new Date(dayIso + "T00:00:00Z"), monday = new Date(d); monday.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return { quarter:d.getUTCFullYear() + "-Q" + (Math.floor(d.getUTCMonth() / 3) + 1), month:dayIso.slice(0, 7), week:monday.toISOString().slice(0, 10), night:dayIso };
}
export function reconTier(done = {}, dayIso) { const p = reconPeriods(dayIso); for (const [tier, days] of RECON_TIERS) if (done[tier] !== p[tier]) return { tier, days }; return { tier:"", days:0 }; }
export function reconDone(done = {}, tier, dayIso) { const p = reconPeriods(dayIso), from = RECON_TIERS.findIndex(x => x[0] === tier), out = { ...done }; for (const [t] of RECON_TIERS.slice(Math.max(0, from))) out[t] = p[t]; return out; }

// Pause, resume and cancel of a running pull. Checked between molecules and between search windows, so the part in hand is always finished and stored.
export class PullCancelled extends Error { constructor() { super("Cancelled. Everything pulled so far is kept."); this.name = "PullCancelled"; this.cancelled = true; } }
export function createControl() {
  let state = "running", waiting = [];
  const release = () => { const w = waiting; waiting = []; w.forEach(f => f()); };
  return { get state() { return state; },
    pause() { if (state === "running") state = "paused"; return state; },
    resume() { if (state === "paused") { state = "running"; release(); } return state; },
    cancel() { state = "cancelled"; release(); return state; },
    async hold() { while (state === "paused") await new Promise(ok => waiting.push(ok)); if (state === "cancelled") throw new PullCancelled(); } };
}

// Median and 95th percentile of the recorded times.
export function quantiles(list) { const a = [...list].sort((x, y) => x - y), at = q => a.length ? a[Math.min(a.length - 1, Math.ceil(q * a.length) - 1)] : null; return { n:a.length, median:at(0.5), p95:at(0.95) }; }

// What one pull may do. Swift: the saved search, checked PMID by PMID. Deep: also every other PubMed date and PubMed Central. Audit: as Deep, with every citation downloaded again.
export const DEPTHS = { swift:{ label:"Swift", allDates:false, pmc:false, refetch:false }, deep:{ label:"Deep", allDates:true, pmc:true, refetch:false }, audit:{ label:"Audit", allDates:true, pmc:true, refetch:true } };
