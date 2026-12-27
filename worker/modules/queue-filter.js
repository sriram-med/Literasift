// 5.0 Phase 2d: the All Assignments filters in one place. The server uses them to filter /api/assignments, and the page
// uses the same source (QUEUE_FILTER_SRC) for its own list, so a filter on a paged list and on the full list cannot disagree.
// Everything comes in through the arguments: the row (as /api/state sends it), its article (slimArticle), the filter, and ctx:
//   { today:"YYYY-MM-DD", me:email, oneLc:boolean, LC:{ isOpenWork, isLateScreening, needsScreening }, pendingEvidence:Set of PMIDs }.
export function isOpenItem(a, ctx) { return ctx.oneLc ? ctx.LC.isOpenWork(a) || Boolean(a.ftw) : !["Complete", "Full text needed"].includes(a.status); }
export function isLateItem(a, ctx) { return a.ftw ? a.ftw.due < ctx.today : ctx.oneLc ? ctx.LC.isLateScreening(a, ctx.today) : Boolean(isOpenItem(a, ctx) && a.dueAt && a.dueAt < ctx.today); }
export function isUnassignedItem(a, ctx) { return a.ftw ? !a.ftw.owner : !a.reviewer && (!ctx.oneLc || ctx.LC.needsScreening(a)); }
export function dueOk(a, f, ctx) {
  if (!f.due) return true;
  if (f.due === "overdue") return isLateItem(a, ctx);
  if (!isOpenItem(a, ctx) || !a.dueAt) return false;
  const d = String(a.dueAt).slice(0, 10);
  if (f.due === "today") return d === ctx.today;
  const w = new Date(Date.parse(ctx.today + "T00:00:00Z") + 7 * 864e5).toISOString().slice(0, 10);
  return d >= ctx.today && d <= w;
}
export function mahOk(a, f) { return !f.mah || !a || !a.mah || a.mah.s === "in" || (f.mahU === "1" && a.mah.s === "unknown"); }
export function specialOk(a, f, ctx) {
  if (!f.special) return true;
  const q = a.qc || null;
  return Boolean({ nodecision:a.status === "Complete" && !a.disposition && !a.stage, unassigned:isUnassignedItem(a, ctx), overdue:isLateItem(a, ctx),
    qcreturned:q && q.status === "returned", qcpending:q && q.status === "pending", pendingevidence:ctx.pendingEvidence ? ctx.pendingEvidence.has(a.pmid) : false }[f.special]);
}
export function indStatusOf(art) {
  return art && art.indicationCheck && art.indicationCheck.status && !art.indicationCheck.failedAt ? art.indicationCheck.status
    : (art && art.clinical && art.clinical.indication) || (art && art.indicationCheck && art.indicationCheck.indication) ? "unchecked" : "none";
}
export function clinOk(art, f) {
  if (!f.route && !f.tto && !f.combo && !f.label && !f.timing) return true;
  if (f.label && indStatusOf(art || {}) !== f.label) return false;
  const c = (art || {}).clinical || null;
  if (!c) return !f.route && !f.tto && !f.combo && !f.timing;
  if (f.timing && ((c.temporal || {}).category || "unknown") !== f.timing) return false;
  if (f.route && !(f.route === "none" ? !(c.routes || []).length : (c.routes || []).some(r => r.code === f.route))) return false;
  if (f.tto && ((c.temporal || {}).bucket || "unknown") !== f.tto) return false;
  if (f.combo && ((c.combination || {}).kind || "") !== f.combo) return false;
  return true;
}
export function isLikely(art) {
  const x = art || {}, fc = x.caseFacts || {};
  return Boolean(fc.caseReport && (fc.minimum || {}).patient && (x.events || []).length && (fc.patient || {}).count !== undefined && ((fc.patient || {}).count || 1) <= 1);
}
// More filters on the article itself: open access, full text, source, country, and important medical events or ICSR candidates.
export function oaGroup(art) { const a = art || {}; return !a.oaCheckedAt ? "unchecked" : a.oaIsOpen ? "open" : "closed"; }
export function ftGroup(art) { const a = art || {}; return a.fullTextKey ? "stored" : a.fullTextLink ? "link" : "none"; }
export function sourceOf(art) { return (art && art.source) || "PubMed"; }
// place comes with the page data and is worked out in modules/country.js, so the filter agrees with the country shown on the card.
export function artCountry(a) { return a && a.place ? a.place.n || "" : (a && a.patientCountry && a.patientCountry.name) || (a && a.affiliationCountry) || (a && a.journalCountry) || ""; }
export function articleOk(art, f) {
  return (!f.oa || oaGroup(art) === f.oa) && (!f.ft || ftGroup(art) === f.ft) && (!f.source || (f.source === "pubmed") === (sourceOf(art) === "PubMed"))
    && (!f.country || (artCountry(art) || "Unknown") === f.country)
    && (!f.ime || (f.ime === "ime" ? Boolean(art && art.imeCount > 0) : Boolean(art && art.caseFacts && art.caseFacts.minimum && art.caseFacts.minimum.verdict === "Valid ICSR candidate")));
}
// Every filter of the main row and of More filters. q matches the PMID, the title and the molecules.
// mols: one or more molecules, joined with "|". An article found for any of them stays.
export function molsOk(molecules, mols) { return !mols || String(mols).split("|").some(m => (molecules || []).includes(m)); }
export function rowMatches(a, art, f, ctx) {
  const q = String(f.q || "").trim().toLowerCase();
  return (!f.client || (f.client === "none" ? !a.client : a.client === f.client)) && (!f.status || a.status === f.status) && (!f.portfolio || a.portfolio === f.portfolio)
    && (!f.molecule || (a.molecules || []).includes(f.molecule)) && molsOk(a.molecules, f.mols)
    && (!f.assignee || (f.assignee === "none" ? !a.reviewer : f.assignee === "me" ? a.reviewer === ctx.me : a.reviewer === f.assignee))
    && dueOk(a, f, ctx) && mahOk(a, f) && articleOk(art, f)
    && (!q || (a.pmid + " " + ((art || {}).title || "") + " " + (a.molecules || []).join(" ")).toLowerCase().includes(q))
    && specialOk(a, f, ctx) && clinOk(art, f);
}
// The order of the list: likely case reports first, newest or oldest PMID, folder number (numbers: PMID to number), or score (the default).
export function rowOrder(f, artOf, numbers) {
  const pm = a => Number(a.pmid) || 0, num = a => numbers ? numbers[a.pmid] || 0 : 0;
  const base = f.sort === "number" && numbers ? (x, y) => num(x) - num(y) : f.sort === "newest" ? (x, y) => pm(y) - pm(x) : f.sort === "oldest" ? (x, y) => pm(x) - pm(y) : (x, y) => (y.score || 0) - (x.score || 0) || pm(y) - pm(x);
  return f.sort === "likely" ? (x, y) => Number(isLikely(artOf(y))) - Number(isLikely(artOf(x))) || (y.score || 0) - (x.score || 0) : base;
}
// 5.0 Phase 2d: what the list header shows for a whole tab (not one page): the counts on the quick chips and the summary, and the
// choices the filter menus offer. rows are full rows as /api/state sends them; ctx.LC also carries isWaiting.
export function queueFacets(rows, artOf, ctx) {
  const n = { total:rows.length, open:0, late:0, waiting:0, unassigned:0, qcreturned:0, qcpending:0, nodecision:0, likely:0, ime:0 };
  const mols = new Set(), people = new Set(), countries = new Set(), routes = new Map();
  for (const a of rows) {
    const art = artOf(a) || {};
    if (isOpenItem(a, ctx)) n.open++;
    if (isLateItem(a, ctx)) n.late++;
    if (ctx.oneLc && ctx.LC.isWaiting && ctx.LC.isWaiting(a)) n.waiting++;
    if (isUnassignedItem(a, ctx)) n.unassigned++;
    if (a.qc && a.qc.status === "returned") n.qcreturned++;
    if (a.qc && a.qc.status === "pending") n.qcpending++;
    if (a.status === "Complete" && !a.disposition && !a.stage) n.nodecision++;
    if (isLikely(art)) n.likely++;
    if (art.imeCount > 0) n.ime++;
    for (const m of a.molecules || []) if (m) mols.add(m);
    if (a.reviewer) people.add(a.reviewer);
    countries.add(artCountry(art) || "Unknown");
    for (const r of ((art.clinical || {}).routes || [])) routes.set(r.code, r.term);
  }
  const abc = (x, y) => String(x).localeCompare(String(y));
  return { counts:n, molecules:[...mols].sort(abc), people:[...people].sort(abc), countries:[...countries].sort(abc), routes:[...routes].sort((x, y) => abc(x[1], y[1])) };
}
export const FILTER_KEYS = ["client", "status", "portfolio", "molecule", "mols", "assignee", "due", "mah", "mahU", "oa", "ft", "source", "country", "ime", "q", "special", "route", "tto", "combo", "label", "timing", "sort"];
export const QUEUE_FILTER_SRC = "(()=>{" + [isOpenItem, isLateItem, isUnassignedItem, dueOk, mahOk, specialOk, indStatusOf, clinOk, isLikely, oaGroup, ftGroup, sourceOf, artCountry, articleOk, molsOk, rowMatches, rowOrder].map(String).join("") +
  "return {isOpenItem,isLateItem,isUnassignedItem,dueOk,mahOk,specialOk,indStatusOf,clinOk,isLikely,oaGroup,ftGroup,sourceOf,artCountry,articleOk,molsOk,rowMatches,rowOrder};})()";
