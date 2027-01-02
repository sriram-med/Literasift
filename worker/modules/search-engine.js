// Search engine core (search engine overhaul, Modules A 3 and B 11-13, 18-19).
//
// Pure logic with the PubMed call injected, so every rule here is tested without the network:
// - the date fields a strategy can use, and the exact PubMed clause for each;
// - adaptive partitioning: a count preflight for every window, date halving until each part is retrievable, and for a single day that is still too
//   large, halving by PMID range ([uid]), which PubMed accepts as a search field (checked against live ESearch, 12 Dec 2026);
// - an exact identifier check on every part (count = ids returned = unique ids), a second count after retrieval to catch records added meanwhile,
//   and never a silent truncation: anything not verified is returned as an unresolved part;
// - multi-strategy discovery that keeps, for every PMID, the date fields (routes) that found it.

// PubMed's own limit: ESearch returns at most the first 10,000 records of a search (E-utilities in depth, NBK25499).
export const ESEARCH_MAX = 9999;

// The date fields a strategy may use. Each is a separate event in a record's life; they are never treated as the same date.
export const DATE_FIELDS = {
  crdt:{ tag:"crdt", label:"Create date [crdt]", meaning:"the day the PubMed record was first created" },
  edat:{ tag:"edat", label:"Entry date [edat]", meaning:"the date PubMed uses for processing and Most Recent sorting; set to the publication date for records entered over a year after publication" },
  dp:{ tag:"dp", label:"Publication date [dp]", meaning:"print or electronic publication date as supplied by the publisher" },
  mhda:{ tag:"mhda", label:"MeSH date [mhda]", meaning:"the date the record was indexed with MeSH terms (the entry date until it is indexed)" },
  lr:{ tag:"lr", label:"Modification date [lr]", meaning:"the date the record was last revised" },
};
export const FIELD_ALIASES = { pdat:"dp", publication:"dp", create:"crdt", entry:"edat", mesh:"mhda", modification:"lr" };
export const normField = f => DATE_FIELDS[f] ? f : FIELD_ALIASES[f] || "";

// Named strategies. A strategy is a list of fields whose results are united; "any" is the app's historic created-or-published choice.
export const STRATEGIES = {
  crdt:{ fields:["crdt"], label:"Create date [crdt]" },
  edat:{ fields:["edat"], label:"Entry date [edat]" },
  pdat:{ fields:["dp"], label:"Publication date [dp]" },
  mhda:{ fields:["mhda"], label:"MeSH date [mhda]" },
  any:{ fields:["crdt", "dp"], label:"Created or published ([crdt] OR [dp])" },
  all:{ fields:["crdt", "edat", "mhda", "dp"], label:"Created, entered, MeSH-indexed or published (union of four date fields)" },
};
export const strategyFields = s => (STRATEGIES[s]?.fields || (Array.isArray(s) ? s.map(normField).filter(Boolean) : [normField(s)].filter(Boolean)));

const slash = d => String(d).replaceAll("-", "/");
export const dateClause = (field, from, to) => { const tag = DATE_FIELDS[normField(field)]?.tag; if (!tag) throw new Error("Unknown date field: " + field); return slash(from) + "[" + tag + "]:" + slash(to) + "[" + tag + "]"; };
export const uidClause = (lo, hi) => lo + ":" + hi + "[uid]";
export function windowTerm(query, { field, from, to, uid } = {}) {
  const parts = ["(" + query + ")"];
  if (field) parts.push("(" + dateClause(field, from, to) + ")");
  if (uid) parts.push("(" + uidClause(uid[0], uid[1]) + ")");
  return parts.join(" AND ");
}

const DAY = 86400000;
export const addDays = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);
export const daySpan = (from, to) => Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / DAY);

// A count is only usable when PubMed gave a whole number; an ESearch answer is only complete when it lists exactly that many unique PMIDs.
export const countOf = r => /^\d+$/.test(String(r?.count ?? "")) && Number.isSafeInteger(Number(r.count)) ? Number(r.count) : null;
export function exactIds(r) {
  const n = countOf(r); if (n === null || !Array.isArray(r?.idlist)) return null;
  const ids = r.idlist.map(String); if (ids.some(id => !/^[1-9]\d*$/.test(id))) return null;
  return new Set(ids).size === ids.length && ids.length === n ? ids : null;
}

// Adaptive partitioned discovery for one query, one date field and one date range.
// esearch(term, { retmax }) must return PubMed's esearchresult. Returns every PMID found, one record per executed part, and the parts that could not be
// verified (never dropped silently). Options: limit (records per part), maxUid (top of the PMID range used for single-day splitting), maxParts.
export async function discover({ esearch, query, field, from, to, limit = ESEARCH_MAX, maxUid = 99999999, maxParts = 4000, onPart = null, termFor = null, oneCall = false }) {
  const ids = new Set(), parts = [], unresolved = []; let calls = 0;
  const stack = [{ from, to, uid:null }];
  while (stack.length) {
    if (parts.length + unresolved.length >= maxParts) { for (const p of stack.splice(0)) unresolved.push({ ...p, field, reason:"Too many parts in one discovery; resume from here" }); break; }
    const p = stack.shift(), term = termFor ? termFor(p.from, p.to, p.uid) : windowTerm(query, { field, from:p.from, to:p.to, uid:p.uid });
    // oneCall: the count and the identifiers are asked for together, and the count in the same answer is what they are checked against.
    const pre = await esearch(term, { retmax:oneCall ? limit : 0 }); calls++;
    const expected = countOf(pre);
    if (expected === null) { unresolved.push({ ...p, field, term, reason:"PubMed gave no count" }); continue; }
    const info = { translation:String(pre.querytranslation || ""), warnings:pre.warninglist || null, errors:pre.errorlist || null };
    if (expected > limit) {
      if (p.from < p.to) { const mid = addDays(p.from, Math.floor(daySpan(p.from, p.to) / 2)); stack.unshift({ from:p.from, to:mid, uid:p.uid }, { from:addDays(mid, 1), to:p.to, uid:p.uid }); continue; }
      // One day still holds more than one search can return: split it by PMID range. Each half is a disjoint [uid] interval, so the union is exact.
      const [lo, hi] = p.uid || [1, maxUid];
      if (hi > lo) { const m = Math.floor((lo + hi) / 2); stack.unshift({ from:p.from, to:p.to, uid:[lo, m] }, { from:p.from, to:p.to, uid:[m + 1, hi] }); continue; }
      unresolved.push({ ...p, field, term, expected, reason:"One PMID range still exceeds the ESearch limit" }); continue;
    }
    let got = oneCall && expected > 0 ? exactIds(pre) || [] : [], verified = expected === 0 || got.length > 0;
    if (!verified) {
      // Retrieve, then ask for the count again: a count that moved during retrieval (records added meanwhile) means the part is searched once more.
      for (let attempt = 0; attempt < 3 && !verified; attempt++) {
        const r = await esearch(term, { retmax:Math.min(limit, expected + 50) }); calls++;
        const exact = exactIds(r);
        if (exact) { got = exact; verified = true; if (countOf(r) > limit) { verified = false; break; } }
        else got = (r?.idlist || []).map(String).filter(id => /^[1-9]\d*$/.test(id));
      }
    }
    for (const id of got) ids.add(id);
    const rec = { from:p.from, to:p.to, uid:p.uid, field, term, expected, retrieved:got.length, verified, ...info };
    if (verified) parts.push(rec); else unresolved.push({ ...rec, reason:"Identifiers returned did not match PubMed's count" });
    if (onPart) await onPart(rec, got);
  }
  return { ids:[...ids], parts, unresolved, complete:unresolved.length === 0, calls };
}

// Discovery over several date fields. Each field is searched separately so that every PMID keeps the routes (fields) that found it;
// the result is the union. A field that could not be verified leaves the whole result incomplete.
export async function discoverStrategy({ esearch, query, strategy, from, to, limit = ESEARCH_MAX, maxUid, onPart }) {
  const fields = strategyFields(strategy); if (!fields.length) throw new Error("Unknown strategy: " + strategy);
  const routes = new Map(), byField = {}, parts = [], unresolved = []; let calls = 0;
  for (const field of fields) {
    const r = await discover({ esearch, query, field, from, to, limit, maxUid, onPart });
    calls += r.calls; parts.push(...r.parts); unresolved.push(...r.unresolved); byField[field] = r.ids.length;
    for (const id of r.ids) (routes.get(id) || routes.set(id, []).get(id)).push(field);
  }
  return { ids:[...routes.keys()], routes:Object.fromEntries(routes), byField, parts, unresolved, complete:unresolved.length === 0, calls };
}

// Exact set comparison of two PMID collections (never counts alone).
export function setDiff(a, b) {
  const A = new Set([...a].map(String)), B = new Set([...b].map(String));
  const shared = [...A].filter(x => B.has(x)), onlyA = [...A].filter(x => !B.has(x)), onlyB = [...B].filter(x => !A.has(x));
  return { shared, onlyA, onlyB, countA:A.size, countB:B.size };
}

// Integrity of one run, stage by stage. A run is complete only when every stage holds; otherwise the first stage that does not is named.
export function integrity({ expected, discovered = [], persisted = [], withMetadata = [], mapped = [], assigned = [], unavailable = [] }) {
  const u = new Set(discovered.map(String)), unav = new Set(unavailable.map(String)), need = [...u].filter(x => !unav.has(x));
  const has = list => { const s = new Set(list.map(String)); return need.filter(x => s.has(x)).length; };
  const stages = [
    { stage:"source count", ok:expected !== null && expected !== undefined, value:expected ?? null, of:null },
    { stage:"identifiers retrieved", ok:expected === discovered.length, value:discovered.length, of:expected ?? null },
    { stage:"unique identifiers", ok:u.size === discovered.length, value:u.size, of:discovered.length },
    { stage:"persisted", ok:has(persisted) === need.length, value:has(persisted), of:need.length },
    { stage:"metadata", ok:has(withMetadata) === need.length, value:has(withMetadata), of:need.length },
    { stage:"mapped to molecule", ok:has(mapped) === need.length, value:has(mapped), of:need.length },
    { stage:"assignment created", ok:has(assigned) === need.length, value:has(assigned), of:need.length },
  ];
  const failed = stages.find(s => !s.ok);
  return { complete:!failed, firstGap:failed ? failed.stage : "", stages, unavailable:[...unav] };
}

// The last day a source has finished: PubMed stamps dates on US Eastern time, so a day is complete only after midnight there (plus a margin).
export function easternDay(date = new Date()) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone:"America/New_York", year:"numeric", month:"2-digit", day:"2-digit" });
  return f.format(date);
}
export function lastCompleteSourceDay(now = new Date(), marginHours = 2) { return addDays(easternDay(new Date(now.getTime() - marginHours * 3600000)), -1); }

// A fixed search term (any date logic already in it) split by PMID range until every part fits in one ESearch answer. Used when a single
// day holds more than 9,999 records: the [uid] ranges are disjoint, so the union of the verified parts is exactly the term's result.
export async function uidPartition({ esearch, term, limit = ESEARCH_MAX, maxUid = 99999999, maxParts = 400 }) {
  const ids = new Set(), parts = [], unresolved = []; let calls = 0;
  const stack = [[1, maxUid]];
  while (stack.length) {
    if (parts.length + unresolved.length >= maxParts) { for (const u of stack.splice(0)) unresolved.push({ uid:u, reason:"Too many parts" }); break; }
    const [lo, hi] = stack.shift(), t = "(" + term + ") AND (" + lo + ":" + hi + "[uid])";
    const pre = await esearch(t, { retmax:0 }); calls++;
    const expected = countOf(pre);
    if (expected === null) { unresolved.push({ uid:[lo, hi], term:t, reason:"PubMed gave no count" }); continue; }
    if (expected > limit) { if (hi > lo) { const m = Math.floor((lo + hi) / 2); stack.unshift([lo, m], [m + 1, hi]); } else unresolved.push({ uid:[lo, hi], term:t, expected, reason:"One PMID still exceeds the limit" }); continue; }
    let got = [], verified = expected === 0;
    for (let attempt = 0; attempt < 3 && !verified && expected > 0; attempt++) {
      const r = await esearch(t, { retmax:Math.min(limit, expected + 50) }); calls++;
      const exact = exactIds(r); if (exact && countOf(r) <= limit) { got = exact; verified = true; } else got = (r?.idlist || []).map(String).filter(id => /^[1-9]\d*$/.test(id));
    }
    got.forEach(id => ids.add(id));
    (verified ? parts : unresolved).push({ uid:[lo, hi], term:t, expected, retrieved:got.length, ...(verified ? {} : { reason:"Identifiers returned did not match PubMed's count" }) });
  }
  return { ids:[...ids], parts, unresolved, complete:unresolved.length === 0, expected:parts.reduce((n, p) => n + (p.expected || 0), 0), calls };
}

// Every PMID one fixed search term finds, with proof that the list is whole, or a plain statement that it is not. One answer when it fits;
// a term with more records than one ESearch answer can carry is split by PMID range (uidPartition). A cut-off or short answer is never returned
// as complete: the caller shows "incomplete" and the reason instead of counting or classifying a partial list.
export async function completeSearch({ esearch, term, limit = ESEARCH_MAX, maxUid = 99999999, maxParts = 400 }) {
  const valid = list => (Array.isArray(list) ? list : []).map(String).filter(id => /^[1-9]\d*$/.test(id));
  const first = await esearch(term, { retmax:limit }), count = countOf(first), translation = String(first?.querytranslation || "");
  let calls = 1;
  if (count === null) return { ids:[...new Set(valid(first?.idlist))], count:null, complete:false, calls, parts:0, translation, reason:"PubMed gave no count" };
  const exact = exactIds(first);
  if (exact) return { ids:exact, count, complete:true, calls, parts:1, translation, reason:"" };
  if (count <= limit) {
    // A short, padded or duplicated answer: asked again, and kept only when it matches its own count.
    let best = [...new Set(valid(first.idlist))];
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await esearch(term, { retmax:Math.min(limit, count + 50) }); calls++;
      const again = exactIds(r); if (again && countOf(r) <= limit) return { ids:again, count:countOf(r), complete:true, calls, parts:1, translation, reason:"" };
      const got = [...new Set(valid(r?.idlist))]; if (got.length > best.length) best = got;
    }
    return { ids:best, count, complete:false, calls, parts:0, translation, reason:"PubMed returned " + best.length + " of " + count + " PMIDs" };
  }
  const part = await uidPartition({ esearch, term, limit, maxUid, maxParts }); calls += part.calls;
  return { ids:part.ids, count:part.complete ? part.ids.length : count, complete:part.complete, calls, parts:part.parts.length, translation,
    reason:part.complete ? "" : part.unresolved.length + " PMID range(s) could not be read in full" };
}
