// Insights dashboard (enterprise E4): one filtered list of work items (screening articles or cases) and the counts behind every chart.
// Pure: the caller builds the items from the state (respecting what the viewer may see); this file filters and counts. Every chart is computed
// from the same filtered list the table shows, so a number on a chart is always the length of the list a click on it opens.
import { TTO_BUCKETS, TEMPORAL_CATEGORIES } from "./clinical-context.js";

export const FILTER_KEYS = ["client", "molecule", "route", "temporal", "tto", "combination", "status", "drug", "event", "pair", "label", "indication", "overdue", "q"];

export function filterItems(items, f = {}) {
  const q = String(f.q || "").trim().toLowerCase();
  return items.filter(it =>
    (!f.client || it.clientId === f.client) && (!f.molecule || it.molecule === f.molecule) &&
    (!f.route || (f.route === "none" ? !it.routes.length : it.routes.some(r => r.code === f.route))) &&
    (!f.temporal || it.temporal.category === f.temporal) && (!f.tto || it.temporal.bucket === f.tto) &&
    (!f.combination || it.combination.kind === f.combination) && (!f.status || it.status === f.status) &&
    (!f.drug || it.drugs.includes(f.drug)) && (!f.event || it.events.includes(f.event)) &&
    (!f.pair || it.pairs.some(p => p.join(" + ") === f.pair)) && (!f.overdue || it.overdue) && (!f.label || (it.indication?.status || "none") === f.label) && (!f.indication || (it.indication?.text || "").toLowerCase() === f.indication) &&
    (!q || (it.title + " " + it.pmid + " " + it.number + " " + it.molecule + " " + it.drugs.join(" ") + " " + it.events.join(" ") + " " + (it.indication?.text || "")).toLowerCase().includes(q)));
}

const tally = (list, keyOf) => { const m = new Map(); for (const it of list) for (const k of [].concat(keyOf(it)).filter(Boolean)) m.set(k, (m.get(k) || 0) + 1); return m; };
const top = (m, n) => [...m].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, n);

export function insightsOf(items, f = {}, { rows = 300 } = {}) {
  const list = filterItems(items, f);
  const tto = TTO_BUCKETS.map(([key, label]) => ({ key, label, n:list.filter(it => it.temporal.bucket === key).length }));
  tto.push({ key:"unknown", label:"Not known", n:list.filter(it => it.temporal.bucket === "unknown").length });
  const temporal = Object.entries(TEMPORAL_CATEGORIES).map(([key, label]) => ({ key, label, n:list.filter(it => it.temporal.category === key).length })).filter(x => x.n);
  const routeCounts = tally(list, it => it.routes.length ? it.routes.map(r => r.code + "|" + r.term) : ["none|Not stated"]);
  const routes = top(routeCounts, 12).map(([k, n]) => { const [key, label] = k.split("|"); return { key, label, n }; });
  const combos = top(tally(list, it => it.combination.kind), 8).map(([key, n]) => ({ key, label:key, n }));
  const pairs = top(tally(list, it => it.pairs.map(p => p.join(" + "))), 10).map(([key, n]) => ({ key, label:key, n, interacting:list.some(it => it.interactingPairs.includes(key)) }));
  // Drug-event matrix: the most frequent suspect drugs and events, and how many items carry each combination.
  const topDrugs = top(tally(list, it => it.drugs), 8).map(([k]) => k), topEvents = top(tally(list, it => it.events), 10).map(([k]) => k);
  const cells = topEvents.map(e => topDrugs.map(d => list.filter(it => it.drugs.includes(d) && it.events.includes(e)).length));
  // Approved use: whether the reported indication is named in the US label, in a fixed order so the chart reads the same every time.
  const LABELS = [["on_label", "Named in the US label"], ["similar", "Similar wording in the label"], ["not_in_label", "Not named in the US label"], ["no_label", "No US label found"], ["unchecked", "Indication not yet checked"], ["none", "No indication found"]];
  const labels = LABELS.map(([key, label]) => ({ key, label, n:list.filter(it => (it.indication?.status || "none") === key).length })).filter(x => x.n);
  const indications = top(tally(list, it => it.indication?.text ? it.indication.text.toLowerCase() : ""), 10).map(([key, n]) => ({ key, label:key, n, offLabel:list.filter(it => it.indication?.text?.toLowerCase() === key && it.indication.status === "not_in_label").length }));
  const statuses = top(tally(list, it => it.status), 10).map(([key, n]) => ({ key, label:key, n }));
  const clients = top(tally(list, it => it.clientName), 12).map(([key, n]) => ({ key, label:key, n, overdue:list.filter(it => it.clientName === key && it.overdue).length }));
  const known = list.map(it => it.temporal.latencyDays).filter(d => d != null && d >= 0).sort((a, b) => a - b);
  const median = known.length ? (known.length % 2 ? known[known.length >> 1] : (known[known.length / 2 - 1] + known[known.length / 2]) / 2) : null;
  return {
    total:items.length, matched:list.length,
    kpis:{ items:list.length, withTiming:known.length, medianLatencyDays:median == null ? null : Math.round(median * 10) / 10,
      beforeExposure:list.filter(it => it.temporal.category === "before").length, multiDrug:list.filter(it => it.pairs.length).length,
      interacting:list.filter(it => it.interactingPairs.length).length, withIndication:list.filter(it => it.indication?.text).length, notInLabel:list.filter(it => it.indication?.status === "not_in_label").length, overdue:list.filter(it => it.overdue).length, routeStated:list.filter(it => it.routes.length).length },
    charts:{ tto, temporal, routes, combos, pairs, labels, indications, statuses, clients, matrix:{ drugs:topDrugs, events:topEvents, cells } },
    options:{ routes:[...new Map(items.flatMap(it => it.routes.map(r => [r.code, r.term]))).entries()].map(([code, term]) => ({ code, term })).sort((x, y) => x.term.localeCompare(y.term)), clients:top(tally(items, it => it.clientId ? it.clientId + "|" + it.clientName : ""), 100).map(([k]) => { const [id, name] = k.split("|"); return { id, name }; }),
      molecules:[...new Set(items.map(it => it.molecule).filter(Boolean))].sort().slice(0, 300), statuses:[...new Set(items.map(it => it.status))].sort() },
    rows:list.slice(0, rows).map(it => ({ kind:it.kind, id:it.id, pmid:it.pmid, number:it.number, title:it.title, client:it.clientName, molecule:it.molecule, status:it.status, overdue:it.overdue,
      routes:it.routes.map(r => r.term), latencyDays:it.temporal.latencyDays, temporal:it.temporal.categoryLabel, combination:it.combination.kind, indication:it.indication?.text || "", labelStatus:it.indication?.status || "none", drugs:it.drugs.slice(0, 4), events:it.events.slice(0, 4) }))
  };
}
