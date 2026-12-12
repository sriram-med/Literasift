// Molecule intelligence registry, query compiler, query validation and the PubMed translation inspector
// (search engine overhaul, Module A 1, 2, 4, 5, 6, 10).
//
// The compiler turns approved registry terms into one reproducible Boolean query: the same approved terms always give the same string, character for
// character, so a version hash proves which search ran. A client's validated custom strategy is never rewritten: it is only validated and inspected.

// ---- Registry ----
export const TERM_TYPES = ["inn", "usan", "ban", "brand", "salt", "combination", "historical", "devcode", "spelling", "synonym", "client_alias", "mesh", "supplementary"];
export const TERM_STATUS = ["proposed", "approved", "rejected", "retired"];
const isDay = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));

// Validates one registry record. Every synonym carries provenance (source and who added it), an approval status and effective dates.
export function checkTerm(t) {
  const errs = [];
  if (!t || typeof t !== "object") return ["Not a term record"];
  if (!String(t.molecule || "").trim()) errs.push("molecule is required");
  if (!String(t.term || "").trim()) errs.push("term is required");
  if (/["\[\]()]/.test(String(t.term || ""))) errs.push("term may not contain quotes, brackets or parentheses");
  if (!TERM_TYPES.includes(t.type)) errs.push("type must be one of " + TERM_TYPES.join(", "));
  if (!TERM_STATUS.includes(t.status)) errs.push("status must be one of " + TERM_STATUS.join(", "));
  if (!t.provenance || !String(t.provenance.source || "").trim()) errs.push("provenance.source is required");
  if (!t.provenance || !String(t.provenance.addedBy || "").trim()) errs.push("provenance.addedBy is required");
  if (t.effectiveFrom && !isDay(t.effectiveFrom)) errs.push("effectiveFrom must be YYYY-MM-DD");
  if (t.effectiveTo && !isDay(t.effectiveTo)) errs.push("effectiveTo must be YYYY-MM-DD");
  if (t.effectiveFrom && t.effectiveTo && t.effectiveTo < t.effectiveFrom) errs.push("effectiveTo is before effectiveFrom");
  if (t.type === "client_alias" && !String(t.clientId || "").trim()) errs.push("a client alias needs clientId");
  return errs;
}
const norm = s => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
// The approved terms of a molecule in effect on a date, for one client (client aliases of other clients are left out). Sorted, so the order is stable.
export function activeTerms(registry, molecule, date, clientId = "") {
  return (registry || []).filter(t => norm(t.molecule) === norm(molecule) && t.status === "approved" && (!t.effectiveFrom || t.effectiveFrom <= date) && (!t.effectiveTo || t.effectiveTo >= date)
    && (t.type !== "client_alias" || (clientId && t.clientId === clientId)))
    .sort((a, b) => norm(a.term).localeCompare(norm(b.term)) || a.type.localeCompare(b.type));
}

// ---- Compiler ----
const quote = s => '"' + String(s).trim().replace(/\s+/g, " ") + '"';
// Field sets per term type. Names are searched in title and abstract, as substance names [nm] and as MeSH headings where the registry says they are MeSH.
const FIELDS_FOR = { mesh:["mh"], supplementary:["nm"], devcode:["tiab", "nm"], default:["tiab", "nm"] };
export function compileQuery({ terms = [], extraFields = [], allFields = false, journals = [], exclusions = [], limits = "" } = {}) {
  const pieces = new Set();
  for (const t of terms) {
    const fields = [...(FIELDS_FOR[t.type] || FIELDS_FOR.default), ...extraFields, ...(allFields ? ["all"] : [])];
    for (const f of uniqSorted(fields)) pieces.add(quote(t.term) + "[" + f + "]");
  }
  if (!pieces.size) throw new Error("No approved terms to compile");
  let q = "(" + [...pieces].sort().join(" OR ") + ")";
  if (journals.length) q += " AND (" + uniqSorted(journals.map(j => quote(j) + "[ta]")).join(" OR ") + ")";
  if (limits) q += " AND (" + limits + ")";
  const ex = (exclusions || []).filter(x => x && x.approved === true && String(x.clause || "").trim());
  if (ex.length) q += " NOT (" + uniqSorted(ex.map(x => "(" + x.clause.trim() + ")")).join(" OR ") + ")";
  const v = validateQuery(q); if (!v.ok) throw new Error("Compiled query is invalid: " + v.errors.join("; "));
  return q;
}
const uniqSorted = list => [...new Set(list)].sort();

// ---- Validation ----
// PubMed search field tags (PubMed Help, search field descriptions and tags), short and long forms, lower case. A tag outside this list is reported:
// PubMed does not reject it, it drops the term and still answers with a count (observed on live ESearch: "metformn[tabx]" became a phrase not found).
export const PUBMED_TAGS = new Set(["ad", "affiliation", "all", "all fields", "au", "author", "auid", "book", "cois", "cn", "corporate author", "crdt", "date - create", "dcom", "date - completion",
  "ec", "ed", "editor", "edat", "date - entry", "filter", "sb", "subset", "fau", "full author name", "1au", "first author name", "ir", "investigator", "isbn", "ip", "issue", "ta", "journal", "jour", "la", "language",
  "lastau", "last author name", "lid", "location id", "mhda", "date - mesh", "majr", "mesh major topic", "sh", "mesh subheading", "subheading", "mh", "mesh", "mesh terms", "lr", "date - modification", "nm",
  "supplementary concept", "substance name", "ot", "other term", "pg", "pagination", "ps", "personal name as subject", "pa", "pharmacological action", "pl", "place of publication", "pmid", "uid",
  "dp", "pdat", "date - publication", "pt", "publication type", "pubn", "publisher", "pb", "rn", "ec/rn number", "si", "secondary source id", "gr", "grant number", "tiab", "title/abstract", "tt",
  "transliterated title", "ti", "title", "tw", "text word", "vi", "volume", "mh:noexp", "mesh:noexp", "majr:noexp", "sh:noexp", "mesh terms:noexp", "mesh major topic:noexp", "pmcid", "doi", "aid", "conflict of interest statements", "conflict of interest statement", "jid", "nlm unique id", "text words", "publication date", "entry date", "create date", "mesh date", "ptyp", "pubmed pmcid", "auid", "ti:~", "tiab:~"]);
export function tagsIn(query) { return [...String(query || "").matchAll(/\[([^\]]+)\]/g)].map(m => m[1]); }
export function validateQuery(query) {
  const q = String(query || ""), errors = [], warnings = [];
  if (!q.trim()) errors.push("The query is empty");
  let depth = 0; for (const c of q.replace(/"[^"]*"/g, "")) { if (c === "(") depth++; else if (c === ")") depth--; if (depth < 0) break; }
  if (depth !== 0) errors.push("Parentheses do not balance");
  if ((q.match(/"/g) || []).length % 2) errors.push("Quotation marks do not pair up");
  for (const tag of tagsIn(q)) {
    const t = tag.trim().toLowerCase().replace(/:~\d+$/, "");
    if (!PUBMED_TAGS.has(t)) errors.push("Unknown field tag [" + tag + "]: PubMed would drop that term");
  }
  const flat = q.replace(/"[^"]*"/g, '"x"');
  if (/\b(AND|OR|NOT)\s*\)/.test(flat) || /\(\s*(AND|OR|NOT)\b/.test(flat) || /^\s*(AND|OR|NOT)\b/.test(flat) || /\b(AND|OR|NOT)\s*$/.test(flat)) errors.push("An operator has nothing on one side");
  if (/\b(and|or|not)\b/.test(flat.replace(/"x"/g, "")) && !/\b(AND|OR|NOT)\b/.test(flat)) warnings.push("Lower-case and/or/not are read as words, not operators");
  if (/\*\s*\[/.test(q) || /\b\w{1,3}\*/.test(q)) warnings.push("A short truncated word (*) can match far more than intended");
  return { ok:errors.length === 0, errors, warnings };
}

// ---- Translation inspector ----
// Reads PubMed's own answer to a search: the query as PubMed understood it, the automatic term mapping, and every warning and error. For a precise or
// custom strategy (every term field-tagged on purpose) a dropped term is blocking: the search ran, but not the search that was approved.
export function inspectTranslation(submitted, r, { mode = "custom" } = {}) {
  const w = r?.warninglist || {}, e = r?.errorlist || {}, issues = [];
  const add = (severity, kind, detail) => issues.push({ severity, kind, detail:String(detail) });
  for (const x of e.fieldsnotfound || []) add("blocking", "field not found", x);
  for (const x of e.phrasesnotfound || []) add(mode === "pubmed" ? "warning" : "blocking", "term not found (dropped)", x);
  for (const x of w.quotedphrasesnotfound || []) add(mode === "pubmed" ? "warning" : "blocking", "quoted phrase not found (dropped)", x);
  for (const x of w.phrasesignored || []) add("warning", "phrase ignored", x);
  for (const x of w.outputmessages || []) add("warning", "PubMed message", x);
  for (const t of r?.translationset || []) if (t?.from && t?.to && t.to !== t.from) add(mode === "pubmed" ? "info" : "warning", "automatic term mapping", t.from + " → " + t.to);
  for (const tag of tagsIn(submitted)) { const t = tag.trim().toLowerCase().replace(/:~\d+$/, ""); if (!PUBMED_TAGS.has(t)) add("blocking", "invalid field tag", "[" + tag + "]"); }
  const translation = String(r?.querytranslation || "");
  if (!translation && Number(r?.count) > 0) add("warning", "no translation", "PubMed returned no query translation");
  return { submitted:String(submitted || ""), translation, issues, blocking:issues.some(i => i.severity === "blocking"), count:/^\d+$/.test(String(r?.count ?? "")) ? Number(r.count) : null };
}

// ---- Branch diagnostics ----
// branches: [{ label, ids }] for each OR branch of a strategy (one per synonym or field). Reports each branch's size, what only it contributes,
// the overlap with the rest, branches that add nothing, and branches far larger than the others.
export function branchDiagnostics(branches, { outlierFactor = 10 } = {}) {
  const sets = branches.map(b => ({ label:b.label, set:new Set((b.ids || []).map(String)) })), union = new Set(sets.flatMap(s => [...s.set]));
  const sizes = sets.map(s => s.set.size).filter(n => n > 0).sort((a, b) => a - b), median = sizes.length ? sizes[Math.floor(sizes.length / 2)] : 0;
  const rows = sets.map((s, i) => {
    const others = new Set(sets.filter((_, j) => j !== i).flatMap(o => [...o.set])), unique = [...s.set].filter(x => !others.has(x));
    return { label:s.label, count:s.set.size, unique:unique.length, uniqueIds:unique.slice(0, 200), overlap:s.set.size - unique.length,
      zero:s.set.size === 0, adds_nothing:s.set.size > 0 && unique.length === 0, outlier:median > 0 && s.set.size >= outlierFactor * median };
  });
  return { total:union.size, median, branches:rows };
}

// ---- Query versions ----
export async function sha256Text(text) { return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text))))].map(b => b.toString(16).padStart(2, "0")).join(""); }
// A new immutable version. Earlier versions are never edited; the change records who, what (a diff of the terms), when it takes effect and why.
export async function nextVersion(versions, { query, by, reason, effectiveFrom, at = new Date().toISOString() }) {
  const list = (versions || []).slice().sort((a, b) => (a.version || 0) - (b.version || 0)), prev = list[list.length - 1] || null;
  if (!String(query || "").trim()) throw new Error("query is required");
  if (!String(by || "").trim()) throw new Error("by is required");
  if (!String(reason || "").trim()) throw new Error("a reason is required for a new search version");
  if (!isDay(effectiveFrom)) throw new Error("effectiveFrom must be YYYY-MM-DD");
  if (prev && effectiveFrom < prev.effectiveFrom) throw new Error("a new version cannot take effect before the current one (" + prev.effectiveFrom + ")");
  if (prev && prev.query === query) throw new Error("the query is unchanged");
  const v = validateQuery(query); if (!v.ok) throw new Error("query is invalid: " + v.errors.join("; "));
  const termsOf = q => new Set(String(q).match(/"[^"]+"\[[^\]]+\]|[\w\-]+\[[^\]]+\]/g) || []);
  const before = prev ? termsOf(prev.query) : new Set(), after = termsOf(query);
  return { version:(prev?.version || 0) + 1, query, hash:await sha256Text(query), by, reason, effectiveFrom, at, previousHash:prev?.hash || "",
    change:{ added:[...after].filter(x => !before.has(x)).sort(), removed:[...before].filter(x => !after.has(x)).sort() } };
}
// The dates a version change asks to re-screen: from its effective date up to the day before the next version (or up to "through").
export function rescreenRange(versions, version, through) {
  const list = (versions || []).slice().sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom)), i = list.findIndex(v => v.version === version);
  if (i < 0) return null; const next = list[i + 1];
  const to = next ? new Date(Date.parse(next.effectiveFrom + "T00:00:00Z") - 86400000).toISOString().slice(0, 10) : through;
  return list[i].effectiveFrom <= to ? { from:list[i].effectiveFrom, to } : null;
}

// ---- Regression library ----
// A reference set is a list of PMIDs confirmed relevant for a molecule. A new strategy may not lose any of them unless each loss is approved with a reason.
export function regressionCheck(reference, foundIds, approvedLosses = []) {
  const found = new Set((foundIds || []).map(String)), ok = new Map((approvedLosses || []).filter(x => x && x.pmid && String(x.reason || "").trim()).map(x => [String(x.pmid), x]));
  const lost = (reference || []).map(String).filter(id => !found.has(id));
  const unapproved = lost.filter(id => !ok.has(id));
  return { reference:(reference || []).length, retained:(reference || []).length - lost.length, lost, unapproved, approved:lost.filter(id => ok.has(id)), pass:unapproved.length === 0 };
}
