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
// The order of the list: likely case reports first, ICSR priority first (High, Medium, Low, from modules/icsr-flags.js), newest or oldest PMID,
// folder number (numbers: PMID to number), or score (the default).
export function icsrRank(art) { const t = art && art.icsr && art.icsr.t; return t === "High" ? 2 : t === "Medium" ? 1 : 0; }
export function rowOrder(f, artOf, numbers) {
  const pm = a => Number(a.pmid) || 0, num = a => numbers ? numbers[a.pmid] || 0 : 0;
  const base = f.sort === "number" && numbers ? (x, y) => num(x) - num(y) : f.sort === "newest" ? (x, y) => pm(y) - pm(x) : f.sort === "oldest" ? (x, y) => pm(x) - pm(y) : (x, y) => (y.score || 0) - (x.score || 0) || pm(y) - pm(x);
  if (f.sort === "icsr") return (x, y) => icsrRank(artOf(y)) - icsrRank(artOf(x)) || Number(isLikely(artOf(y))) - Number(isLikely(artOf(x))) || (y.score || 0) - (x.score || 0) || pm(y) - pm(x);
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
// The rest of what the list page shows for a whole tab (5.0 Phase 2d, paged mode), with the page's own rules:
//   workload: the summary strip over every row of the tab (open, due today, overdue, QC returned, complete, waiting for full text);
//   clin: the clinical summary tiles over every row of the tab;
//   molecules: per molecule, the rows of the chosen client (the molecule row above the list);
//   groups: per client and per client and molecule, the filtered rows, with how many are complete and open (the list's group headings).
// ctx.LC carries isClosedWork, needsScreening and screenDue too; clientOf(a) gives the row's client id or "".
export function isDoneItem(a, ctx) { return ctx.oneLc ? ctx.LC.isClosedWork(a) : a.status === "Complete"; }
export function queueSummary(rows, filtered, artOf, f, ctx, clientOf = a => a.client || "") {
  const t = ctx.today, w = { open:0, dueToday:0, late:0, qcreturned:0, done:0, waiting:0 };
  const cl = x => (x && x.clinical) || {}, clin = { route:0, after_start:0, before:0, comed:0, fdc:0, on_label:0, not_in_label:0, unchecked:0 };
  const mols = new Map();
  for (const a of rows) {
    const art = artOf(a) || {};
    if (isOpenItem(a, ctx)) w.open++;
    if (ctx.oneLc ? ctx.LC.needsScreening(a) && ctx.LC.screenDue(a) === t : isOpenItem(a, ctx) && a.dueAt === t) w.dueToday++;
    if (isLateItem(a, ctx)) w.late++;
    if (a.qc && a.qc.status === "returned") w.qcreturned++;
    if (isDoneItem(a, ctx)) w.done++;
    if (ctx.oneLc && ctx.LC.isWaiting && ctx.LC.isWaiting(a)) w.waiting++;
    const c = cl(art), tm = (c.temporal || {}).category, k = (c.combination || {}).kind, st = indStatusOf(art);
    if ((c.routes || []).length) clin.route++;
    if (tm === "after_start") clin.after_start++; if (tm === "before") clin.before++;
    if (k === "With co-medication") clin.comed++; if (k === "Fixed-dose combination") clin.fdc++;
    if (st === "on_label") clin.on_label++; if (st === "not_in_label") clin.not_in_label++; if (st === "unchecked") clin.unchecked++;
    if (!f.client || (f.client === "none" ? !a.client : a.client === f.client)) for (const m of new Set((a.molecules || []).filter(Boolean))) mols.set(m, (mols.get(m) || 0) + 1);
  }
  const groups = {};
  for (const a of filtered) {
    const c = clientOf(a), m = ctx.molOf ? ctx.molOf(a) : ((a.molecules || [])[0] || ""), d = isDoneItem(a, ctx), o = isOpenItem(a, ctx);
    for (const key of [c, c + "|" + m]) { const g = groups[key] || (groups[key] = { n:0, done:0, open:0 }); g.n++; if (d) g.done++; if (o) g.open++; }
  }
  return { workload:w, clin, molecules:[...mols], groups, rows:rows.length, matched:filtered.length };
}
// The new All Assignments list (flag assignments_v2): its steps, buckets, due days and "Due first" order, one source for the page
// (modules/assignments-client.js) and the server. ctx.LC also carries workStep, isWaiting, isClosedWork and needsScreening.
export const V2_STEPS = [["todo", "To screen"], ["late", "Overdue"], ["free", "Unassigned"], ["wait", "Full text"], ["qc", "With QC"], ["back", "Sent back"], ["mr", "Medical review"], ["done", "Closed"]];
export function v2Step(k, a, ctx) {
  const L = ctx.LC;
  return k === "todo" ? L.needsScreening(a) : k === "late" ? isLateItem(a, ctx) : k === "free" ? isUnassignedItem(a, ctx) : k === "wait" ? L.isWaiting(a)
    : k === "qc" ? L.workStep(a) === "qc_pending" : k === "back" ? L.workStep(a) === "qc_returned" : k === "mr" ? L.workStep(a) === "medical_review" : k === "done" ? L.isClosedWork(a) : true;
}
export function v2DueOf(a) { return String((a.ftw && a.ftw.due) || a.dueAt || "").slice(0, 10); }
export function v2Bucket(a, ctx) { return isLateItem(a, ctx) ? "late" : ctx.LC.isClosedWork(a) ? "done" : ctx.LC.isWaiting(a) ? "wait" : ctx.LC.needsScreening(a) ? "todo" : "next"; }
export function v2Count(list, ctx) { const v = { late:0, todo:0, wait:0, next:0, done:0 }; for (const a of list) v[v2Bucket(a, ctx)]++; return v; }
export function v2PlusDays(d, n) { return new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10); }
// av: { clients:[ids, "none" for no client], step, day ("late", "later" or a date) }
export function v2Matches(a, av, ctx) {
  const cs = av.clients || [], inClient = !cs.length || cs.includes(a.client || "none");
  const day = av.day, closed = ctx.LC.isClosedWork(a), late = isLateItem(a, ctx);
  const inDay = !day || (day === "late" ? late : day === "later" ? !closed && !late && v2DueOf(a) > v2PlusDays(ctx.today, 13) : !closed && !late && v2DueOf(a) === day);
  return inClient && inDay && (!av.step || v2Step(av.step, a, ctx));
}
// "Due first": overdue, then open by due date, then closed; newest PMID first within a day.
export function v2DueOrder(list, ctx) {
  const r = a => isLateItem(a, ctx) ? 0 : ctx.LC.isClosedWork(a) ? 2 : 1, k = new Map(list.map(a => [a, r(a) + (v2DueOf(a) || "9999")]));
  return list.sort((a, b) => k.get(a) < k.get(b) ? -1 : k.get(a) > k.get(b) ? 1 : Number(b.pmid) - Number(a.pmid));
}
// The Picture view of the new list: when the open articles are due (overdue, each of the next 14 days, later) and the open articles
// by molecule, person, client and country, each with its buckets, largest first. mine: the rows of the chosen clients and molecules.
export function v2Picture(mine, ctx, artOf) {
  const t = ctx.today, open = mine.filter(a => !ctx.LC.isClosedWork(a)), days = {};
  let late = 0, later = 0;
  for (const a of open) { if (isLateItem(a, ctx)) { late++; continue; } const d = v2DueOf(a); if (d >= t && d <= v2PlusDays(t, 13)) days[d] = (days[d] || 0) + 1; else if (d > v2PlusDays(t, 13)) later++; }
  const group = key => { const m = new Map(); for (const a of open) for (const k of key(a)) { if (!m.has(k)) m.set(k, []); m.get(k).push(a); } return [...m].map(([label, l]) => ({ label, v:v2Count(l, ctx), n:l.length })).sort((a, b) => b.n - a.n); };
  return { late, days, later, molecule:group(a => (a.molecules || []).length ? a.molecules : ["No molecule"]), person:group(a => [a.reviewer || ""]),
    client:group(a => [a.client || "none"]), country:group(a => [artCountry(artOf(a) || {}) || ""]) };
}
export const FILTER_KEYS = ["client", "status", "portfolio", "molecule", "mols", "assignee", "due", "mah", "mahU", "oa", "ft", "source", "country", "ime", "q", "special", "route", "tto", "combo", "label", "timing", "sort"];
export const QUEUE_FILTER_SRC = "(()=>{" + [isOpenItem, isLateItem, isUnassignedItem, isDoneItem, dueOk, mahOk, specialOk, indStatusOf, clinOk, isLikely, icsrRank, oaGroup, ftGroup, sourceOf, artCountry, articleOk, molsOk, rowMatches, rowOrder, queueSummary, v2Step, v2DueOf, v2Bucket, v2Count, v2PlusDays, v2Matches, v2DueOrder, v2Picture].map(String).join("") +
  "return {isOpenItem,isLateItem,isUnassignedItem,isDoneItem,dueOk,mahOk,specialOk,indStatusOf,clinOk,isLikely,icsrRank,oaGroup,ftGroup,sourceOf,artCountry,articleOk,molsOk,rowMatches,rowOrder,queueSummary,V2_STEPS:" + JSON.stringify(V2_STEPS) + ",v2Step,v2DueOf,v2Bucket,v2Count,v2PlusDays,v2Matches,v2DueOrder,v2Picture};})()";
