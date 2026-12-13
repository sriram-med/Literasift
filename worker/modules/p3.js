// P3 (pilot, flag delta_refresh): refreshes send only what changed.
//
// The page keeps the whole state answer (/api/state) it loaded, with the state's version tag. After a save, or when the live-sync notice is
// accepted, it asks /api/state?since=<tag>. The server builds the same answer it always builds for this viewer, compares it with the summary
// it kept of the last answer it gave this viewer at that tag, and sends only the differences:
//   - lists of records with an id (assignments, cases, ...): records added or changed, ids removed;
//   - large keyed objects (articles, caseMeta, ...): keys added or changed, keys removed;
//   - everything else: the whole value, when it changed.
// The page applies them and checks the order of every list against a hash the server sends (when records moved, the server also sends
// the list's order). When anything does not add up (unknown tag,
// a list out of order, an error), it falls back to the full answer, so a refresh is never wrong, only sometimes not smaller.
//
// A summary is built only from the answer this viewer was given, so a difference can never carry another viewer's data.
// applyStateDelta and hashText are also sent to the browser as source text, so they must not use anything from this module's scope.

// A fast 53-bit string hash (cyrb53). Not for security: it only tells whether a record's text changed.
export function hashText(str, seed) {
  let h1 = 0xdeadbeef ^ (seed || 0), h2 = 0x41c6ce57 ^ (seed || 0);
  for (let i = 0, ch; i < str.length; i++) { ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507); h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507); h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

const MAP_MIN_KEYS = 40;
const isPlain = v => v !== null && typeof v === "object" && !Array.isArray(v);
const isIdList = v => Array.isArray(v) && v.length > 0 && v.every(x => isPlain(x) && (typeof x.id === "string" || typeof x.id === "number"));
const isBigMap = v => isPlain(v) && Object.keys(v).length >= MAP_MIN_KEYS && Object.values(v).every(x => x === null || typeof x === "object");
export const orderHash = ids => hashText(ids.map(String).join("\u0001"));

// The summary kept for one answer: a hash per top-level value, per record of each id list, per key of each large keyed object.
export function stateSignature(full) {
  const sig = { keys: Object.keys(full), whole: {}, lists: {}, maps: {} };
  for (const k of sig.keys) {
    const v = full[k];
    if (isIdList(v)) { const m = new Map(); for (const x of v) m.set(String(x.id), hashText(JSON.stringify(x))); sig.lists[k] = m; }
    else if (isBigMap(v)) { const m = new Map(); for (const [key, x] of Object.entries(v)) m.set(key, hashText(JSON.stringify(x))); sig.maps[k] = m; }
    else sig.whole[k] = hashText(JSON.stringify(v === undefined ? null : v));
  }
  return sig;
}

// The differences between the answer summarised in `prev` and the new answer `full` (whose summary is `next`).
export function stateDelta(prev, full, next, { etag = "", since = "" } = {}) {
  const d = { delta: true, etag, since, keys: next.keys, set: {}, lists: {}, maps: {} };
  for (const k of next.keys) {
    const v = full[k];
    if (next.lists[k]) {
      const was = prev.lists[k];
      if (!was) { d.set[k] = v; continue; }
      const upsert = v.filter(x => was.get(String(x.id)) !== next.lists[k].get(String(x.id)));
      const remove = [...was.keys()].filter(id => !next.lists[k].has(id));
      const ids = v.map(x => String(x.id)), gone = new Set(remove), rebuilt = [...was.keys()].filter(id => !gone.has(id));
      const known = new Set(rebuilt); for (const id of ids) if (!known.has(id)) rebuilt.push(id);
      const moved = orderHash(rebuilt) !== orderHash(ids);   // the page would rebuild another order: send the order itself (rare)
      if (upsert.length || remove.length || moved) d.lists[k] = { upsert, remove, n: v.length, order: orderHash(ids), ...(moved ? { ids } : {}) };
    } else if (next.maps[k]) {
      const was = prev.maps[k];
      if (!was) { d.set[k] = v; continue; }
      const upsert = {}; let changed = false;
      for (const [key, h] of next.maps[k]) if (was.get(key) !== h) { upsert[key] = v[key]; changed = true; }
      const remove = [...was.keys()].filter(key => !next.maps[k].has(key));
      if (changed || remove.length) d.maps[k] = { upsert, remove, n: next.maps[k].size };
    } else if (prev.whole[k] !== next.whole[k] || !prev.keys.includes(k)) d.set[k] = v === undefined ? null : v;
  }
  return d;
}

// The page side: the previous answer plus the differences gives the new answer, or null when it does not add up (then the page loads the
// whole answer). The previous answer is not changed.
export function applyStateDelta(prev, d, hash) {
  if (!prev || !d || d.delta !== true || !Array.isArray(d.keys)) return null;
  const order = ids => hash(ids.map(String).join("\u0001"));
  const out = {};
  for (const k of d.keys) {
    if (Object.prototype.hasOwnProperty.call(d.set, k)) { out[k] = d.set[k]; continue; }
    const was = prev[k];
    if (d.lists[k]) {
      if (!Array.isArray(was)) return null;
      const L = d.lists[k], gone = new Set(L.remove.map(String)), fresh = new Map(L.upsert.map(x => [String(x.id), x])), list = [];
      for (const x of was) { const id = String(x.id); if (gone.has(id)) continue; if (fresh.has(id)) { list.push(fresh.get(id)); fresh.delete(id); } else list.push(x); }
      for (const x of fresh.values()) list.push(x);
      if (Array.isArray(L.ids)) { const at = new Map(list.map(x => [String(x.id), x])); if (L.ids.some(id => !at.has(String(id)))) return null; list.length = 0; for (const id of L.ids) list.push(at.get(String(id))); }
      if (list.length !== L.n || order(list.map(x => x.id)) !== L.order) return null;
      out[k] = list;
    } else if (d.maps[k]) {
      if (was === null || typeof was !== "object") return null;
      const M = d.maps[k], obj = Object.assign({}, was);
      for (const key of M.remove) delete obj[key];
      Object.assign(obj, M.upsert);
      if (Object.keys(obj).length !== M.n) return null;
      out[k] = obj;
    } else {
      if (!Object.prototype.hasOwnProperty.call(prev, k)) return null;
      out[k] = was;
    }
  }
  return out;
}

// What the server keeps: the summary of the last two answers per viewer, for at most 40 viewers (least recently used goes first).
export function deltaMemo({ perViewer = 2, viewers = 40 } = {}) {
  const memo = new Map();
  return {
    get(email, etag) { const list = memo.get(email); return list ? (list.find(x => x.etag === etag) || null) : null; },
    put(email, etag, sig) {
      const list = (memo.get(email) || []).filter(x => x.etag !== etag); list.unshift({ etag, sig }); memo.delete(email); memo.set(email, list.slice(0, perViewer));
      while (memo.size > viewers) memo.delete(memo.keys().next().value);
    },
    clear() { memo.clear(); },
    latest() { return [...memo].map(([email, list]) => [email, list[0]]); },
    get size() { return memo.size; },
  };
}

// FAERS context for a signal review: reports that name the drug, and reports that name the drug and the event. Counts of spontaneous reports,
// never incidence. `total` runs one openFDA count query (search string in, number out).
export async function faersPair(total, { names, event }) {
  const term = x => String(x || "").replace(/["\\]/g, " ").trim();
  const drugExpr = names.map(term).filter(Boolean).slice(0, 6).map(n => 'patient.drug.openfda.generic_name:"' + n + '" OR patient.drug.medicinalproduct:"' + n + '"').join(" OR ");
  if (!drugExpr) throw new Error("No drug name to search.");
  const drugReports = await total("(" + drugExpr + ")");
  const count = drugReports ? await total("(" + drugExpr + ') AND patient.reaction.reactionmeddrapt:"' + term(event) + '"') : 0;
  return { count, drugReports, source: "FAERS (openFDA), fetched by LiteraSift", at: new Date().toISOString(), names: names.slice(0, 6) };
}

// P5: a summary as plain JSON, so it can be kept in the store across restarts and deploys. Ids and hashes only, never record content.
export function sigToJson(etag, sig) {
  const pack = m => { const ids = [], h = []; for (const [k, v] of m) { ids.push(k); h.push(v); } return { ids, h }; };
  return { v: 1, etag, keys: sig.keys, whole: sig.whole,
    lists: Object.fromEntries(Object.entries(sig.lists).map(([k, m]) => [k, pack(m)])), maps: Object.fromEntries(Object.entries(sig.maps).map(([k, m]) => [k, pack(m)])) };
}
export function sigFromJson(o) {
  if (!o || o.v !== 1 || !Array.isArray(o.keys) || !o.whole || !o.lists || !o.maps) return null;
  const unpack = p => { const m = new Map(); if (!p || !Array.isArray(p.ids) || !Array.isArray(p.h) || p.ids.length !== p.h.length) return null; p.ids.forEach((id, i) => m.set(id, p.h[i])); return m; };
  const lists = {}, maps = {};
  for (const [k, p] of Object.entries(o.lists)) { const m = unpack(p); if (!m) return null; lists[k] = m; }
  for (const [k, p] of Object.entries(o.maps)) { const m = unpack(p); if (!m) return null; maps[k] = m; }
  return { etag: String(o.etag || ""), sig: { keys: o.keys, whole: o.whole, lists, maps } };
}
