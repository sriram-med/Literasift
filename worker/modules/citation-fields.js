// Citation fields: one row per pulled article that carries what its assignments carry (molecule, client, route of administration,
// indication and the US (FDA) label check, onset, co-medication, events, access, workflow), for search results, filters and exports.
// Pure: it reads the state and returns plain rows. Field names follow the stored records (clinical.routes, indicationCheck.status,
// assignment status/disposition/reviewer/dueAt/ird) so other screens and the canonical model can map them one to one.

export const LABEL_STATUS = {
  on_label:"Named in the US label",
  similar:"Similar wording in the US label",
  not_in_label:"Not named in the US label",
  no_label:"No US label found",
  unchecked:"Label not checked yet",
  none:"No indication recorded",
};
export const TTO_BUCKETS = { lt1:"Under 1 day", "1to7":"1 to 7 days", "8to30":"8 to 30 days", "31to90":"31 to 90 days", "91to365":"91 to 365 days", gt365:"Over 1 year", unknown:"Not stated" };
export const TIMING = { after_start:"Onset after start", before:"Onset before drug", unknown:"Not stated" };

// The fields a citation row carries. prefix is the search word (route:oral), filter is the filters key.
export const CITATION_FIELDS = [
  { key:"molecules", label:"Molecule", prefix:"molecule", filter:"molecule" },
  { key:"clients", label:"Client", prefix:"client", filter:"client" },
  { key:"portfolios", label:"Portfolio", prefix:"portfolio", filter:"portfolio" },
  { key:"routes", label:"Route of administration", prefix:"route", filter:"route" },
  { key:"indication", label:"Indication", prefix:"indication", filter:"" },
  { key:"labelStatus", label:"US (FDA) label: approved use", prefix:"label", filter:"label" },
  { key:"timing", label:"Timing", prefix:"", filter:"timing" },
  { key:"tto", label:"Time to onset", prefix:"", filter:"tto" },
  { key:"combination", label:"Products", prefix:"", filter:"combo" },
  { key:"events", label:"Events", prefix:"event", filter:"ime" },
  { key:"country", label:"Country", prefix:"country", filter:"country" },
  { key:"access", label:"Access", prefix:"", filter:"oa" },
  { key:"fullText", label:"Full text", prefix:"", filter:"ft" },
  { key:"source", label:"Source", prefix:"source", filter:"source" },
  { key:"statuses", label:"Assignment status", prefix:"status", filter:"astatus" },
  { key:"dispositions", label:"Disposition", prefix:"disposition", filter:"disposition" },
  { key:"reviewers", label:"Reviewer", prefix:"assignee", filter:"" },
  { key:"ird", label:"Initial receipt date", prefix:"", filter:"" },
  { key:"discoveredBy", label:"Found by date field", prefix:"", filter:"" },
];

const s = x => String(x ?? "").trim();
const uniq = xs => [...new Set(xs.map(s).filter(Boolean))];
export const labelStatusOf = art => {
  const c = art?.indicationCheck;
  if (c?.status && !c.failedAt) return c.status;
  return s(art?.clinical?.indication?.text) || s(c?.indication) ? "unchecked" : "none";
};
export const indicationOf = art => s(art?.indicationCheck?.indication) || s(art?.clinical?.indication?.text);
export const countryOf = art => s(art?.patientCountry?.name) || s(art?.affiliationCountry) || s(art?.journalCountry);
export const accessOf = art => !art?.oaCheckedAt ? "unchecked" : art.oaIsOpen ? "open" : "closed";
export const fullTextOf = art => art?.fullTextKey ? "stored" : art?.fullTextLink ? "link" : "none";

// One row for an article and the assignments the viewer may see.
export function citationRow(state, art, items = [], { hasCase = false } = {}) {
  const clients = state?.clients || [], cname = id => (clients.find(c => c.id === id) || {}).name || "";
  const cl = art?.clinical || {}, t = cl.temporal || {}, comb = cl.combination || {}, ic = art?.indicationCheck || {};
  const events = (art?.events || []).filter(e => e && s(e.term));
  const quote = ((ic.results || []).find(r => r && r.quote) || {}).quote || "";
  return {
    pmid:s(art?.id), title:s(art?.title), journal:s(art?.journal), date:s(art?.date), authors:(art?.authors || []).slice(0, 3), doi:s(art?.doi),
    molecules:uniq(items.flatMap(x => x.molecules || [])), clients:uniq(items.map(x => cname(x.client))), clientIds:uniq(items.map(x => x.client)), portfolios:uniq(items.map(x => x.portfolio)),
    routes:(cl.routes || []).filter(r => r && (r.code || r.term)).map(r => ({ code:s(r.code), term:s(r.term) })),
    indication:indicationOf(art), labelStatus:labelStatusOf(art), labelQuote:s(quote).slice(0, 300), labelCheckedAt:s(ic.checkedAt || ic.at),
    timing:s(t.category) || "unknown", tto:s(t.bucket) || "unknown", latencyDays:Number.isFinite(t.latencyDays) ? t.latencyDays : null,
    combination:s(comb.kind), concomitants:uniq([...(comb.concomitants || []), ...(comb.fixedDose || []).map(x => x?.name)]),
    events:uniq(events.map(e => e.suggested?.pt || e.term)).slice(0, 12), imeCount:Number(art?.imeCount) || events.filter(e => e.ime).length,
    country:countryOf(art), access:accessOf(art), fullText:fullTextOf(art), source:s(art?.source) || "PubMed",
    statuses:uniq(items.map(x => x.status)), dispositions:uniq(items.map(x => x.disposition?.value || x.disposition)), reviewers:uniq(items.map(x => x.reviewer)),
    dueAt:uniq(items.map(x => x.dueAt)).sort()[0] || "", ird:uniq(items.map(x => x.ird)).sort()[0] || "",
    discoveredBy:uniq(art?.discovery?.routes || []),
    hasCase:Boolean(hasCase),
    assignments:items.map(x => ({ id:x.id, portfolio:s(x.portfolio), client:cname(x.client), molecules:x.molecules || [], reviewer:s(x.reviewer), status:s(x.status), disposition:s(x.disposition?.value || x.disposition), dueAt:s(x.dueAt), ird:s(x.ird) })),
  };
}

// The values each search prefix looks in, for runSearch's hit().
export function citationSearchFields(row, art) {
  return {
    pmid:[row.pmid], title:[row.title], author:art?.authors || row.authors, journal:[row.journal], doi:[row.doi], text:[art?.abstract],
    drug:[...row.molecules, ...row.concomitants], molecule:row.molecules, client:row.clients, portfolio:row.portfolios,
    route:row.routes.flatMap(r => [r.term, r.code]), indication:[row.indication], label:[row.labelStatus, LABEL_STATUS[row.labelStatus], row.labelQuote],
    event:row.events, country:[row.country], source:[row.source], status:row.statuses, disposition:row.dispositions.flatMap(d => [d, d.replace(/_/g, " ")]), assignee:row.reviewers,
    case:[], tag:[], patient:[],
  };
}
export const CITATION_PREFIXES = ["molecule", "client", "route", "indication", "label", "country", "source", "disposition"];

// Filters on a row. Empty values mean "any"; "none" means the field is empty.
export function citationMatches(row, f = {}) {
  const want = (key, ok) => !f[key] || ok;
  return want("molecule", row.molecules.some(m => m.toLowerCase() === s(f.molecule).toLowerCase()))
    && want("client", f.client === "none" ? !row.clientIds.length : row.clientIds.includes(f.client))
    && want("route", f.route === "none" ? !row.routes.length : row.routes.some(r => r.code === f.route || r.term.toLowerCase() === s(f.route).toLowerCase()))
    && want("label", row.labelStatus === f.label)
    && want("timing", row.timing === f.timing)
    && want("tto", row.tto === f.tto)
    && want("combo", (row.combination || "") === f.combo)
    && want("ime", f.ime === "ime" ? row.imeCount > 0 : f.ime === "events" ? row.events.length > 0 : true)
    && want("country", (row.country || "Unknown") === f.country)
    && want("oa", row.access === f.oa)
    && want("ft", row.fullText === f.ft)
    && want("source", f.source === "pubmed" ? row.source === "PubMed" : row.source !== "PubMed")
    && want("astatus", row.statuses.includes(f.astatus))
    && want("disposition", f.disposition === "none" ? !row.dispositions.length : row.dispositions.includes(f.disposition))
    && want("indication", row.indication.toLowerCase().includes(s(f.indication).toLowerCase()));
}

// Counts for the filter menus, over the rows found before filters.
export function citationFacets(rows) {
  const tally = (pick) => { const m = new Map(); for (const r of rows) for (const v of pick(r)) if (v) m.set(v, (m.get(v) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))); };
  const routeNames = new Map(); rows.forEach(r => r.routes.forEach(x => routeNames.set(x.code || x.term, x.term || x.code)));
  return {
    molecules:tally(r => r.molecules), clients:tally(r => r.clientIds.map((id, i) => id)), routes:tally(r => r.routes.map(x => x.code || x.term)).map(([k, n]) => [k, n, routeNames.get(k) || k]),
    label:tally(r => [r.labelStatus]), timing:tally(r => [r.timing]), tto:tally(r => [r.tto]), combination:tally(r => [r.combination]),
    countries:tally(r => [r.country || "Unknown"]), access:tally(r => [r.access]), fullText:tally(r => [r.fullText]), statuses:tally(r => r.statuses), dispositions:tally(r => r.dispositions),
    ime:rows.filter(r => r.imeCount > 0).length, withRoute:rows.filter(r => r.routes.length).length, withIndication:rows.filter(r => r.indication).length,
  };
}

// Flat columns for CSV and XLSX exports of the citations list.
export const CITATION_COLUMNS = [
  ["PMID", r => r.pmid], ["Title", r => r.title], ["Journal", r => r.journal], ["Date", r => r.date], ["Authors", r => r.authors.join("; ")], ["DOI", r => r.doi],
  ["Molecules", r => r.molecules.join("; ")], ["Clients", r => r.clients.join("; ")], ["Portfolios", r => r.portfolios.join("; ")],
  ["Route of administration", r => r.routes.map(x => x.term + (x.code ? " (" + x.code + ")" : "")).join("; ")], ["Indication", r => r.indication],
  ["US (FDA) label: approved use", r => LABEL_STATUS[r.labelStatus] || r.labelStatus], ["Label wording", r => r.labelQuote],
  ["Timing", r => TIMING[r.timing] || r.timing], ["Time to onset", r => TTO_BUCKETS[r.tto] || r.tto], ["Products", r => r.combination], ["Co-medication", r => r.concomitants.join("; ")],
  ["Events", r => r.events.join("; ")], ["Important medical events", r => r.imeCount], ["Country", r => r.country], ["Access", r => r.access], ["Full text", r => r.fullText], ["Source", r => r.source],
  ["Assignment status", r => r.statuses.join("; ")], ["Disposition", r => r.dispositions.join("; ")], ["Reviewers", r => r.reviewers.join("; ")], ["Due", r => r.dueAt], ["Initial receipt date", r => r.ird],
  ["Found by date field", r => r.discoveredBy.join("; ")], ["Has a case", r => r.hasCase ? "yes" : "no"],
];
export const citationTable = rows => [CITATION_COLUMNS.map(c => c[0]), ...rows.map(r => CITATION_COLUMNS.map(c => { const v = c[1](r); return v == null ? "" : v; }))];
