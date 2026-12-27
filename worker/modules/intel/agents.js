// LiteraSift 4.0 Alpha: the first background agents (Module A items 2, 3, 5, 8; Module I items 65, 68, 69, 70).
//
// All four are deterministic: they call no model, send nothing outside the platform and change no record. What they produce is findings
// (with the evidence that raised them) and proposals for recovery actions that a manager approves. They read a snapshot of the state that
// the caller passes in, so a run never holds the state document's write lock.
import { exceptionsOf, bottlenecksOf, latestEventAt } from "../ops.js";
import { portfolioCoverage } from "../surveillance.js";
import { buildArticleGraph, GRAPH_VERSION } from "./graph.js";
import { analyseDocument, DOC_INTEL_VERSION } from "./doc-intel.js";
import { contradictionReport, CONTRADICTION_VERSION } from "./contradictions.js";
import { KEYS, readJson } from "./orchestrator.js";
import { emerging, topicMatches, SIGNALS_VERSION } from "./signals.js";
import { paceOf, breachForecast, allocationSuggestions } from "./ops-plan.js";

const DAY = 86400000;
const iso = t => new Date(t).toISOString();

// ---- 1. Surveillance: pulls that did not reconcile, evidence that is still missing, molecules that no search covers ----
export const surveillanceAgent = {
  id:"surveillance", label:"Surveillance watch",
  description:"Looks at the pulls of the last 30 days for windows that did not reconcile and for evidence that is still pending or failed, and at the portfolio for active molecules that no executable search covers. Proposes the existing targeted recovery for each pull; changes nothing itself.",
  reads:["runs", "articles.evidenceStatus", "watches", "clients"], actions:["evidence.retry", "run.repair"], everyMinutes:30,
  limits:{ maxItems:400, maxMs:15000 },
  async run({ state, deps, budget, now = Date.now() }) {
    const findings = [], proposals = [], since = now - 30 * DAY;
    for (const run of state.runs || []) {
      const t = Date.parse(run.time || ""); if (!Number.isFinite(t) || t < since || run.coverage === "running") continue;
      if (!budget.take()) break;
      const label = run.portfolio + (run.molecule ? " · " + run.molecule : ""), subject = { type:"run", id:run.id, label };
      const missing = Number(run.recon?.missing) || 0, gaps = (run.gaps || []).length, partial = ["partial", "failed"].includes(run.coverage);
      if (partial || missing > 0) {
        const severity = run.coverage === "failed" ? "high" : "medium";
        findings.push({ kind:"pull_incomplete", severity, subject, title:"Pull " + label + " " + run.from + " to " + run.to + " did not reconcile",
          detail:(run.coverage === "failed" ? "Every window failed. " : partial ? gaps + " window" + (gaps === 1 ? "" : "s") + " did not reconcile. " : "") + (missing ? missing + " PMID" + (missing === 1 ? "" : "s") + " PubMed counted were not retrieved." : ""),
          evidence:[{ source:"run", id:run.id, coverage:run.coverage || "legacy", gaps, missing }], fingerprint:run.coverage + ":" + missing + ":" + gaps });
        proposals.push({ action:"run.repair", params:{ runId:run.id }, reason:"Re-run the windows of " + label + " that did not reconcile and fetch the missing records. Nothing is deleted and decisions are kept.", evidence:[{ source:"run", id:run.id }] });
      }
      const ready = deps.readiness ? deps.readiness(run) : null;
      if (ready && ready.pending > 0 && now - t > 3600000) {
        findings.push({ kind:"evidence_pending", severity:ready.pending > 20 ? "medium" : "low", subject, title:ready.pending + " article" + (ready.pending === 1 ? "" : "s") + " in " + label + " still without complete evidence",
          detail:"Citation XML, full text or snapshot is pending or failed for these articles more than an hour after the pull.", evidence:[{ source:"run", id:run.id, pending:ready.pending, counts:ready.counts }], fingerprint:String(ready.pending) });
        proposals.push({ action:"evidence.retry", params:{ runId:run.id }, reason:"Retry only the missing evidence of " + label + " (" + ready.pending + " article" + (ready.pending === 1 ? "" : "s") + ").", evidence:[{ source:"run", id:run.id }] });
      }
    }
    const cover = portfolioCoverage(state);
    for (const b of cover.blocking) findings.push({ kind:"molecule_not_searched", severity:"high", subject:{ type:"watch", id:b.portfolio + "|" + b.molecule, label:b.molecule + (b.client ? " (" + b.client + ")" : "") },
      title:b.molecule + " is active but no executable search covers it", detail:b.reasons.join("; "), evidence:[{ source:"portfolio", reasons:b.reasons }], fingerprint:b.reasons.join("|") });
    return { findings, proposals, summary:{ molecules:cover.active, uncovered:cover.blocking.length } };
  },
};

// ---- 2. Extraction: document intelligence and the patient-scoped clinical graph for articles that have full text ----
// deps.extract(pmid) -> clinical extraction (extractClinical), deps.documentXml(pmid) -> stored JATS/XML or null, deps.articleIds() -> PMIDs
// that are in review scope. Graphs are kept outside the state document (intel/articles/<pmid>.json) and rebuilt when the article revision or
// a module version changes.
export const extractionAgent = {
  id:"extraction", label:"Clinical evidence builder",
  description:"For articles in review that have their evidence, reads the document structure (sections, tables, references, citation context, language, quality) and builds a clinical graph scoped to each patient with every link tied to the sentence it came from. Flags evidence that crosses between patients and documents too weak to rely on. Builds a few articles per run.",
  reads:["articles", "evidence.parsed", "evidence.fullText"], actions:["review.attention"], everyMinutes:20,
  limits:{ maxItems:25, maxMs:25000 },
  async run({ state, deps, bucket, budget, input = {} }) {
    const findings = [], proposals = [], built = [];
    const ids = input.pmid ? [String(input.pmid)] : (deps.articleIds ? deps.articleIds() : Object.keys(state.articles || {}));
    for (const pmid of ids) {
      if (budget.left() <= 0) break;
      const article = state.articles?.[pmid]; if (!article) continue;
      const revision = deps.revision ? deps.revision(pmid) : String(article.fullTextKey || article.pullAt || "");
      const stored = (await readJson(bucket, KEYS.article(pmid), null)).value;
      if (!input.pmid && stored && stored.revision === revision && stored.graph?.version === GRAPH_VERSION && stored.document?.version === DOC_INTEL_VERSION) continue;
      if (!budget.take()) break;
      const record = await buildArticleIntel({ pmid, article, revision, deps });
      await bucket.put(KEYS.article(pmid), JSON.stringify(record), { httpMetadata:{ contentType:"application/json" } });
      built.push(pmid);
    }
    // Findings come from every stored record of the articles in scope, so a run that built only a few still reports the rest.
    for (const pmid of ids.slice(0, 2000)) {
      const rec = (await readJson(bucket, KEYS.article(pmid), null)).value;
      if (!rec) continue;
      const subject = { type:"article", id:pmid, label:"PMID " + pmid };
      for (const v of rec.graph?.isolation?.issues || []) findings.push({ kind:"patient_isolation", severity:"high", subject, title:"Evidence of one patient is linked to another in PMID " + pmid,
        detail:v.text, evidence:[{ source:"graph", pmid, ...v }], fingerprint:v.kind + ":" + (v.node || v.edge || "") + ":" + (v.unitId || "") });
      for (const e of rec.graph?.validation?.errors || []) findings.push({ kind:"graph_invalid", severity:"medium", subject, title:"Clinical graph of PMID " + pmid + " failed validation", detail:e, evidence:[{ source:"graph", pmid }], fingerprint:e });
      const conf = rec.document?.confidence;
      if (conf && conf.level === "low") findings.push({ kind:"document_low_confidence", severity:"medium", subject, title:"PMID " + pmid + " has weak source text for extraction",
        detail:conf.issues.map(i => i.text || i.code).join("; "), evidence:[{ source:"document", pmid, score:conf.score, issues:conf.issues.map(i => i.code) }], fingerprint:conf.issues.map(i => i.code).sort().join("|") });
      if (conf && conf.issues.some(i => i.code === "supplement_unread")) findings.push({ kind:"supplement_unread", severity:"low", subject, title:"PMID " + pmid + " has supplementary material that was not read",
        detail:"Supplementary files can hold patient tables. They were listed but not downloaded.", evidence:[{ source:"document", pmid, supplementary:(rec.document.supplementary || []).length }], fingerprint:"supp" });
    }
    return { findings, proposals, summary:{ built:built.length, inScope:ids.length }, scope:f => f.agent === "extraction" && ids.includes(f.subject?.id) };
  },
};

export async function buildArticleIntel({ pmid, article, revision, deps }) {
  const xml = deps.documentXml ? await deps.documentXml(pmid) : null;
  const abstract = String(article.abstract || "");
  const document = analyseDocument({ xml, format:xml ? "jats" : "none", abstract, textLayerUsable:!article.fullTextKey || !/scanned|image only/i.test(article.fullTextStatus || ""), ocr:/ocr/i.test(article.textExtraction || ""), plainLength:abstract.length, docId:pmid });
  let extraction = null, graph = null, error = null;
  try { extraction = deps.extract ? await deps.extract(pmid) : null; } catch (e) { error = String(e.message || e).slice(0, 200); }
  if (extraction) graph = buildArticleGraph(extraction, article);
  const st = document.structure;
  const doc = { version:document.version, confidence:document.confidence, summary:document.summary, title:st?.title || "", ids:st?.ids || {}, declaredLanguage:st?.declaredLanguage || "",
    sections:(st?.sections || []).map(s => ({ path:s.path, level:s.level, sentences:s.paragraphs.reduce((n, p) => n + p.sentences.length, 0) })),
    references:(st?.references || []).slice(0, 300), supplementary:st?.supplementary || [], footnotes:(st?.footnotes || []).slice(0, 100),
    tables:(st?.tables || []).map(t => ({ id:t.id, label:t.label, caption:String(t.caption || "").slice(0, 300), quality:t.quality, footnotes:t.footnotes })),
    units:document.units.slice(0, 3000) };
  return { pmid, revision, builtAt:iso(Date.now()), document:doc,
    graph, extraction:extraction ? { version:extraction.version, patients:(extraction.patients || []).length, aggregateOnly:Boolean(extraction.aggregateOnly) } : null, error };
}

// ---- 3. Quality: contradictions inside a case, between a case and its article, and inside an article's evidence ----
export const qualityAgent = {
  id:"quality", label:"Consistency checker",
  description:"Checks each open case for statements that cannot both be true (a drug withdrawn but still running, a patient recovered who died, an age that does not match its group or the narrative), compares the case with the clinical graph of its article, and flags what disagrees. It never changes the case and never decides which side is right.",
  reads:["cases", "intel.articles"], actions:["review.attention"], everyMinutes:60,
  limits:{ maxItems:600, maxMs:15000 },
  async run({ state, bucket, budget }) {
    const findings = [], seen = [];
    const graphs = new Map();
    for (const c of state.cases || []) {
      if (c.archived || ["Closed", "Submitted", "Deleted"].includes(c.status)) continue;
      if (!budget.take()) break;
      let graph = null;
      if (c.pmid) { if (!graphs.has(c.pmid)) graphs.set(c.pmid, (await readJson(bucket, KEYS.article(c.pmid), null)).value?.graph || null); graph = graphs.get(c.pmid); }
      const report = contradictionReport({ data:c.data || {}, graph, patientId:c.provenance?.patientId || null });
      seen.push(c.id);
      for (const x of report.items) findings.push({ kind:"contradiction", severity:x.severity === "critical" ? "high" : x.severity, subject:{ type:"case", id:c.id, label:"Case " + (c.number || c.id), portfolio:c.portfolio },
        title:x.title, detail:x.advice, evidence:x.sides.map(s => ({ source:s.where, field:s.field, value:s.value })), fingerprint:x.code + ":" + JSON.stringify(x.sides.map(s => s.value)).slice(0, 200), code:x.code });
    }
    return { findings, proposals:[], summary:{ casesChecked:seen.length, version:CONTRADICTION_VERSION } };
  },
};

// ---- 4. Operations: exceptions, bottlenecks, overloaded people and a plain backlog forecast ----
export const operationsAgent = {
  id:"operations", label:"Operations watch",
  description:"Reads the review queue: items overdue, without an owner, returned by QC and not reworked, or stuck; people above their capacity; and how many days the open backlog takes at the closing rate of the last seven days. It also looks ahead at due dates and suggests moving screening work to someone with room; each move waits for a manager's approval.",
  reads:["assignments", "profiles", "lifecycle"], actions:["assign.reassign"], everyMinutes:60,
  limits:{ maxItems:50000, maxMs:15000 },
  async run({ state, deps, budget, now = Date.now() }) {
    const items = state.assignments || []; budget.take(Math.min(items.length, 1));
    const events = deps.lifecycleEvents ? await deps.lifecycleEvents(7) : [];
    const eventAt = latestEventAt(events);
    const ex = exceptionsOf(state, items, { now, eventAt, ...(deps.waitOf ? { waitOf:a => deps.waitOf(state, a) } : {}) }), bn = bottlenecksOf(state, items, { now, eventAt, events, defaultCapacity:deps.defaultCapacity || 100 });
    const findings = [];
    const sev = { inconsistent:"high", overdue:"high", no_owner:"medium", qc_returned_waiting:"medium", stuck:"low", full_text_waiting:"low" };
    for (const [kind, n] of Object.entries(ex.counts)) if (n > 0) {
      const sample = ex.items.filter(r => r.kinds.includes(kind)).slice(0, 10);
      findings.push({ kind:"queue_" + kind, severity:sev[kind] || "low", subject:{ type:"queue", id:kind, label:kind.replaceAll("_", " ") }, title:n + " review item" + (n === 1 ? "" : "s") + ": " + kind.replaceAll("_", " "),
        detail:"Oldest " + Math.max(...sample.map(r => r.ageDays)) + " days in its stage.", evidence:sample.map(r => ({ source:"assignment", id:r.id, pmid:r.articleId, state:r.state, ageDays:r.ageDays, client:r.client })), fingerprint:String(n) });
    }
    for (const p of bn.team) if (p.load > 100) findings.push({ kind:"person_over_capacity", severity:p.load > 150 ? "medium" : "low", subject:{ type:"person", id:p.email, label:p.name }, title:p.name + " holds " + p.open + " open items, " + p.load + "% of capacity",
      detail:"Data entry " + p.de + ", QC " + p.qc + ", medical review " + p.mr + (p.overdue ? ", " + p.overdue + " overdue" : "") + ".", evidence:[{ source:"team", ...p }], fingerprint:String(Math.floor(p.load / 25)) });
    const open = bn.stages.reduce((n, s) => n + s.count, 0), closed = Object.values(bn.flow.closedByDay).reduce((n, v) => n + v, 0), rate = closed / bn.flow.days;
    const forecast = { open, closedLast7:closed, perDay:Math.round(rate * 10) / 10, daysToClear:rate > 0 ? Math.ceil(open / rate) : null, busiest:bn.busiest || null, method:"open items divided by the average closed per day over the last 7 days; no seasonality or arrivals modelled" };
    if (open > 0 && (forecast.daysToClear === null || forecast.daysToClear > 14)) findings.push({ kind:"backlog_forecast", severity:forecast.daysToClear === null ? "medium" : "low", subject:{ type:"queue", id:"backlog", label:"Backlog" },
      title:forecast.daysToClear === null ? open + " items open and none closed in the last 7 days" : "At the current rate the open backlog takes about " + forecast.daysToClear + " days to clear",
      detail:forecast.method + ".", evidence:[{ source:"forecast", ...forecast }], fingerprint:String(forecast.daysToClear === null ? "none" : Math.floor(forecast.daysToClear / 7)) });
    // 4.0 RC: items that will probably be late at the holder's pace, and screening work that could move to someone with room. Each move
    // is a proposal a manager approves; the existing reassignment endpoint then does it.
    const proposals = [];
    if (deps.planInputs) {
      const today = iso(now).slice(0, 10), plan = deps.planInputs(), pace = paceOf(items, { today });
      const late = breachForecast(plan.items, { today, pace });
      if (late.total) findings.push({ kind:"deadline_forecast", severity:late.items.some(x => x.dueAt <= today) ? "high" : "medium", subject:{ type:"queue", id:"deadlines", label:"Due dates" },
        title:late.total + " open item" + (late.total === 1 ? " is" : "s are") + " likely to miss the due date at the current pace", detail:late.method,
        evidence:late.items.slice(0, 10).map(x => ({ source:"assignment", id:x.id, pmid:x.pmid, owner:x.owner, dueAt:x.dueAt, projected:x.projected, perDay:x.perDay })), fingerprint:String(Math.ceil(late.total / 5)) });
      for (const s of allocationSuggestions(plan.items, plan.people, { today, pace, canScreen:plan.canScreen, late:late.items, limit:20 }))
        proposals.push({ action:"assign.reassign", params:{ ids:[s.id], to:s.to, reason:s.reason }, reason:s.reason,
          evidence:[{ source:"assignment", id:s.id, pmid:s.pmid, from:s.from || "nobody", dueAt:s.dueAt, receiverOpen:s.toOpen, receiverCapacity:s.toCapacity }] });
    }
    return { findings, proposals, summary:{ exceptions:ex.items.length, forecast, reassignments:proposals.length } };
  },
};

// ---- 5. Signals (4.0 RC): emerging drug-event patterns and safety topics, for a medical reviewer ----
export const signalAgent = {
  id:"signals", label:"Signal watch",
  description:"Counts the platform's own cases by drug and event, with duplicates and follow-ups counted once, and raises pairs reported more often than the year before, pairs seen for the first time and first serious unlisted reports. It also lists new articles that mention a watched safety topic. It opens no signal review and decides nothing: a medical reviewer does.",
  reads:["cases", "articles", "intel.topics"], actions:[], everyMinutes:24 * 60,
  limits:{ maxItems:100000, maxMs:20000 },
  async run({ state, deps, bucket, budget, now = Date.now() }) {
    const today = iso(now).slice(0, 10), items = deps.signalItems ? deps.signalItems() : [], findings = [];
    budget.take(1);
    const cname = id => (state.clients || []).find(c => c.id === id)?.name || "No client";
    const em = emerging(items, { today });
    for (const p of em.patterns) {
      const first = p.reasons.some(r => r.code === "first_serious_unlisted");
      findings.push({ kind:"emerging_pattern", severity:first ? "high" : p.reasons.some(r => r.code === "more_often") ? "medium" : "low",
        subject:{ type:"pair", id:p.client + "|" + p.product + "|" + p.event, label:cname(p.client) + ": " + p.product + " and " + p.event },
        title:p.reasons.map(r => r.text).join("; "), detail:em.note, evidence:[{ source:"cases", patients:p.patients, reports:p.reports, seriousUnlisted:p.seriousUnlisted, cases:p.cases.slice(0, 10), baselinePatients:p.baselinePatients }],
        fingerprint:p.reasons.map(r => r.code).join(",") + ":" + p.patients });
    }
    const topics = ((await readJson(bucket, KEYS.topics, { topics:[] })).value?.topics || []).filter(t => t.status === "active");
    if (topics.length && deps.topicDocs) {
      const docs = deps.topicDocs({ days:30 });
      for (const t of topics) {
        if (!budget.take()) break;
        const hits = topicMatches(t, docs, { dictionary:deps.dictionaryGroups ? deps.dictionaryGroups(deps.portfoliosOf ? deps.portfoliosOf(t.client) : []) : [], since:t.since || "" });
        if (hits.length) findings.push({ kind:"topic_match", severity:"low", subject:{ type:"topic", id:t.id, label:t.label }, title:hits.length + " article" + (hits.length === 1 ? "" : "s") + " in the last 30 days mention " + t.label,
          detail:"Terms watched: " + t.terms.join(", ") + ". Matched as whole phrases or listed synonyms.", evidence:hits.slice(0, 10).map(h => ({ source:"article", pmid:h.pmid, title:h.title.slice(0, 200), terms:h.terms })), fingerprint:hits.map(h => h.pmid).sort().join(",").slice(0, 300) });
      }
    }
    return { findings, proposals:[], summary:{ cases:items.length, patterns:em.patterns.length, topics:topics.length, version:SIGNALS_VERSION } };
  },
};

export const ALPHA_AGENTS = [surveillanceAgent, extractionAgent, qualityAgent, operationsAgent, signalAgent];
export const AGENT_FLAG = { surveillance:"intel_surveillance", extraction:"intel_extraction", quality:"intel_quality", operations:"intel_operations", signals:"intel_signals" };
