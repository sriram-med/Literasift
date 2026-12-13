// P1 (pilot): independent adjudication, evidence impact and client policy with label history. Pure rules only; the routes in index.js
// read and write the state and call these. Every route that uses them is behind a pilot flag that is off by default.

// ---------------------------------------------------------------- 4. Independent adjudication
// The fields two reviewers can disagree on. Each has a fixed list of values where one exists, so a decision is a value, not free text.
export const DISPUTE_FIELDS = {
  validity:{ label:"Validity (screening decision)", values:["potential_icsr", "aggregate_safety", "excluded", "full_text_needed"] },
  identity:{ label:"Patient or reporter identity", values:["identifiable", "not_identifiable", "same_as_other_report"] },
  event:{ label:"Event versus manifestation", values:["separate_event", "manifestation_of_another_event"] },
  seriousness:{ label:"Seriousness", values:["serious", "non_serious"] },
  listedness:{ label:"Listedness", values:["listed", "unlisted", "unknown"] },
  duplicate:{ label:"Duplicate status", values:["duplicate", "not_duplicate"] },
};
export const VALUE_LABEL = { potential_icsr:"Potential ICSR", aggregate_safety:"Safety present (aggregate)", excluded:"Rejected", full_text_needed:"Full text needed",
  identifiable:"Identifiable", not_identifiable:"Not identifiable", same_as_other_report:"Same as another report", separate_event:"A separate event",
  manifestation_of_another_event:"A manifestation of another event", serious:"Serious", non_serious:"Non-serious", listed:"Listed", unlisted:"Unlisted", unknown:"Unknown",
  duplicate:"Duplicate", not_duplicate:"Not a duplicate" };
export const ADJ_STATES = ["open", "assigned", "decided", "withdrawn"];
export const MIN_RATIONALE = 10;

const lower = s => String(s || "").trim().toLowerCase();
const clip = (s, n) => String(s == null ? "" : s).trim().slice(0, n);

// A position as stored: who holds it, the value, why, and the exact evidence (a quotation and where it is: paragraph, page or table cell).
export function cleanPosition(p, field) {
  const values = DISPUTE_FIELDS[field]?.values || [];
  const value = String(p?.value || "");
  return { by:lower(p?.by), role:clip(p?.role, 40), value:values.includes(value) ? value : "", rationale:clip(p?.rationale, 1500),
    evidence:{ quote:clip(p?.evidence?.quote, 1500), locator:clip(p?.evidence?.locator, 160) } };
}

// Checks a new dispute. Both positions need a holder and a value, and the values must differ (agreeing reviewers have nothing to adjudicate).
export function raiseProblems({ field, positions }) {
  const out = [];
  if (!DISPUTE_FIELDS[field]) out.push("Choose what is disputed.");
  const [a, b] = positions || [];
  if (!a?.by || !b?.by) out.push("Both positions need the reviewer who holds them.");
  if (a?.by && a.by === b?.by) out.push("The two positions must come from two different reviewers.");
  if (!a?.value || !b?.value) out.push("Both positions need a value from the list.");
  if (a?.value && a.value === b?.value) out.push("The two reviewers agree, so there is nothing to adjudicate.");
  return out;
}

// Who must not adjudicate: the holders of either position and the people who did the original work on the record.
export function excludedAdjudicators(adj) {
  return [...new Set([...(adj.positions || []).map(p => p.by), ...(adj.originals || [])].map(lower).filter(Boolean))];
}
export function mayAdjudicate(adj, email) { return Boolean(email) && !excludedAdjudicators(adj).includes(lower(email)); }

// Checks a decision. The adjudicator is not an original reviewer, the value is on the list, and the rationale says why.
export function decideProblems(adj, { by, value, rationale }) {
  const out = [];
  if (!adj || adj.status === "decided" || adj.status === "withdrawn") out.push("This dispute is already closed.");
  if (!mayAdjudicate(adj || {}, by)) out.push("The adjudicator must not be either original reviewer.");
  if (adj?.adjudicator && lower(adj.adjudicator) !== lower(by)) out.push("This dispute is assigned to someone else.");
  if (!(DISPUTE_FIELDS[adj?.field]?.values || []).includes(value)) out.push("Choose the decided value from the list.");
  if (String(rationale || "").trim().length < MIN_RATIONALE) out.push("Give a rationale of at least " + MIN_RATIONALE + " characters.");
  return out;
}
// Which position the decision sides with: A, B, or neither (a third value).
export const sideOf = (adj, value) => (adj.positions || []).find(p => p.value === value)?.side || "other";

// The adjudicated value a screening record must keep: once validity is decided, a disposition or QC approval that contradicts it is refused.
export function adjudicatedValue(adjudications, targetKind, targetId, field) {
  const hit = (adjudications || []).filter(a => a.status === "decided" && a.target?.kind === targetKind && a.target?.id === targetId && a.field === field).at(-1);
  return hit ? { value:hit.decision.value, id:hit.id, by:hit.decision.by, at:hit.decision.at } : null;
}
export const openDispute = (adjudications, targetKind, targetId, field) =>
  (adjudications || []).find(a => (a.status === "open" || a.status === "assigned") && a.target?.kind === targetKind && a.target?.id === targetId && (!field || a.field === field)) || null;

// ---------------------------------------------------------------- 5. Evidence impact
// What a correction or retraction of one article touches: decisions taken on it (and whether they were taken on the current evidence),
// signed records, cases, open or decided disputes, and every issued client pack that listed it. The caller filters by what the viewer may see.
export function evidenceImpact(state, pmid, currentEvidence, { canSee = () => true } = {}) {
  const id = String(pmid || ""), same = (a, b) => Boolean(a && b) && ["efetch", "fulltext", "image"].every(k => (a[k] || "") === (b[k] || ""));
  const decisions = (state.assignments || []).filter(a => a.pmid === id && canSee("assignment", a)).map(a => {
    const decidedOn = a.disposition?.evidence || null, qcOn = a.qc?.evidence || null;
    return { id:a.id, portfolio:a.portfolio, reviewer:a.reviewer || "", disposition:a.disposition?.value || "", decidedAt:a.disposition?.at || "", qc:a.qc?.status || "",
      signed:(a.signatures || []).some(s => !s.superseded), staleDecision:Boolean(a.disposition) && !same(decidedOn, currentEvidence), staleQc:Boolean(a.qc?.decidedAt) && !same(qcOn, currentEvidence) };
  });
  const seen = new Set(decisions.map(d => d.portfolio));
  const cases = (state.cases || []).filter(c => c.pmid === id && canSee("case", c)).map(c => ({ id:c.id, number:c.number || "", portfolio:c.portfolio, status:c.status || "",
    signed:(c.signatures || []).some(s => !s.superseded), locked:Boolean(c.locked) }));
  const clientsSeen = new Set((state.clients || []).filter(c => [...seen].includes(c.name)).map(c => c.id));
  const packs = (state.issuedPacks || []).filter(p => (p.pmids || []).includes(id) && (clientsSeen.has(p.client) || canSee("portfolio", { portfolio:p.clientName, client:p.client })))
    .map(p => ({ id:p.id, client:p.clientName || p.client, from:p.from, to:p.to, revision:p.revision, at:p.at, sha256:p.sha256 || "", frozen:Boolean(p.snapshotSha256) }));
  const disputes = (state.adjudications || []).filter(a => a.target?.pmid === id && canSee("portfolio", { portfolio:a.target.portfolio })).map(a => ({ id:a.id, field:a.field, status:a.status }));
  const followUps = (state.followUps || []).filter(f => f.pmid === id && canSee("portfolio", { portfolio:f.portfolio })).map(f => ({ id:f.id, kind:f.kind, targetId:f.targetId, field:f.field, value:f.value, at:f.at }));
  const changed = decisions.filter(d => d.staleDecision || d.staleQc).length;
  return { pmid:id, decisions, cases, packs, disputes, followUps,
    summary:{ decisions:decisions.length, decidedOnOlderEvidence:changed, signed:decisions.filter(d => d.signed).length + cases.filter(c => c.signed).length, cases:cases.length, packs:packs.length } };
}

// ---------------------------------------------------------------- 6. Client policy and label history
export const ASSESSMENT_TYPES = { listedness:"Listedness (reference safety information)", indication:"Indication approval" };
export const RSI_STATES = ["draft", "approved", "retired"];
// Reference documents saved before P1 have no status. They were saved by managers and have been used for decisions, so they stay usable,
// labelled as legacy, and count as listedness references.
export const rsiStatus = r => r.status || "approved";
export const rsiType = r => r.assessmentType || "listedness";
// Markets are compared by key, so "United States", "USA" and "US" are one market and every EU member state reads as the EU (a centrally
// authorised SmPC). Anything else is kept as written: an unknown market is never mapped to a neighbour.
const EU_STATES = ["austria", "belgium", "bulgaria", "croatia", "cyprus", "czechia", "czech republic", "denmark", "estonia", "finland", "france", "germany", "greece", "hungary", "ireland", "italy", "latvia", "lithuania", "luxembourg", "malta", "netherlands", "poland", "portugal", "romania", "slovakia", "slovenia", "spain", "sweden"];
export function marketKey(m) {
  const x = lower(m).replace(/[.]/g, "").replace(/\s+/g, " ");
  if (["us", "usa", "united states", "united states of america", "fda"].includes(x)) return "us";
  if (["eu", "european union", "ema", "eea"].includes(x) || EU_STATES.includes(x)) return "eu";
  if (["uk", "united kingdom", "great britain", "gb", "mhra"].includes(x)) return "uk";
  return x;
}
const normMarket = marketKey;
// A QC return code names the field it disputes, so a returned article opens at that field and a dispute starts on it.
export const QC_CODE_FIELD = { "Missed adverse event":"validity", "Missed single patient (ICSR)":"validity", "Wrong rejection reason":"validity", "Wrong or missing suspect product":"validity",
  "Not a safety article":"validity", "Duplicate missed":"duplicate", "Other":"validity" };
export const GLOBAL_MARKETS = ["global", "ccds", "core"];

// The client's approved policy in force on a date: the latest approved version whose effective date is on or before it.
export function policyAt(policies, clientId, date) {
  return (policies || []).filter(p => p.client === clientId && p.status === "approved" && (p.effectiveFrom || "") <= date)
    .sort((a, b) => (a.effectiveFrom || "").localeCompare(b.effectiveFrom || "") || a.version - b.version).at(-1) || null;
}

// Which reference applies to one assessment. Never guesses: a market that is not given, a reference that is missing, or two references in
// force at the same time come back as "missing" or "ambiguous" with the reason, and the reviewer records the decision as unknown or picks.
// A US label is never used for another market; a global (core) reference is used for a market only when the client's policy says so.
export function resolveReference({ rsi = [], policies = [] }, { client = "", product = "", market = "", assessmentType = "listedness", date = "" }) {
  const reasons = [], policy = client ? policyAt(policies, client, date) : null, m = normMarket(market || policy?.defaultMarket || "");
  if (!product) return { status:"missing", reasons:["The product is not given."], candidates:[], policy };
  if (!m) return { status:"ambiguous", reasons:["The market is not given, so no market's label can be chosen."], candidates:[], policy };
  const usable = rsi.filter(r => rsiStatus(r) === "approved" && rsiType(r) === assessmentType && lower(r.product) === lower(product) && (!r.effectiveDate || !date || r.effectiveDate <= date));
  const forClient = r => !r.client || r.client === client;
  const local = usable.filter(r => forClient(r) && normMarket(r.market) === m);
  const global = policy?.globalReferenceApplies ? usable.filter(r => forClient(r) && GLOBAL_MARKETS.includes(normMarket(r.market))) : [];
  // A client's own reference outranks a shared one; within a tier, the latest effective version wins, and two in force on the same day are ambiguous.
  const pick = list => {
    if (!list.length) return null;
    const own = list.filter(r => r.client === client), tier = own.length ? own : list;
    const latest = tier.map(r => r.effectiveDate || "").sort().at(-1), top = tier.filter(r => (r.effectiveDate || "") === latest);
    return top;
  };
  const best = pick(local) || pick(global);
  if (!best) {
    const other = usable.filter(r => forClient(r)).map(r => r.market).filter(Boolean);
    reasons.push("No approved " + (ASSESSMENT_TYPES[assessmentType] || assessmentType).toLowerCase() + " reference for " + product + " in " + market + (other.length ? " (references exist for " + [...new Set(other)].join(", ") + ", which are not used for this market)" : "") + ".");
    if (!policy?.globalReferenceApplies && usable.some(r => GLOBAL_MARKETS.includes(normMarket(r.market)))) reasons.push("A global reference exists, but the client's policy does not apply it to this market.");
    return { status:"missing", reasons, candidates:[], policy };
  }
  if (best.length > 1) return { status:"ambiguous", reasons:["Two references are in force on the same date: " + best.map(r => r.market + " v" + r.version).join(", ") + "."], candidates:best, policy };
  const r = best[0];
  if (!local.length) reasons.push("Global reference applied by the client's policy v" + policy.version + ".");
  return { status:"resolved", reasons, rsi:r, candidates:[r], policy };
}

// The pin stored with a listedness decision: the rules, the reference version and the quotation actually used.
export function policyPin(resolution, rsi, passage) {
  return { status:resolution.status, reasons:resolution.reasons.slice(0, 5), policy:resolution.policy ? { id:resolution.policy.id, client:resolution.policy.client, version:resolution.policy.version, effectiveFrom:resolution.policy.effectiveFrom } : null,
    reference:rsi ? { id:rsi.id, product:rsi.product, market:rsi.market, version:rsi.version, effectiveDate:rsi.effectiveDate || "", hash:rsi.hash, legacy:!rsi.status } : null, quotation:String(passage || "").slice(0, 1000) };
}

// The label history of one product: every version by market and assessment type, oldest first, with what replaced it.
export function labelHistory(rsi, product) {
  const rows = (rsi || []).filter(r => !product || lower(r.product) === lower(product)).map(r => ({ id:r.id, product:r.product, market:r.market || "", client:r.client || "", version:r.version,
    effectiveDate:r.effectiveDate || "", assessmentType:rsiType(r), status:rsiStatus(r), legacy:!r.status, hash:r.hash, source:r.source || "", at:r.at, by:r.by, approvedBy:r.approvedBy || "", approvedAt:r.approvedAt || "" }));
  const key = r => [lower(r.product), normMarket(r.market), r.client, r.assessmentType].join("|");
  rows.sort((a, b) => key(a).localeCompare(key(b)) || a.effectiveDate.localeCompare(b.effectiveDate) || String(a.at).localeCompare(String(b.at)));
  rows.forEach((r, i) => { const next = rows.slice(i + 1).find(x => key(x) === key(r) && x.status === "approved"); r.replacedBy = next ? next.version : ""; });
  return rows;
}
