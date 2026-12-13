// LiteraSift 4.0 Alpha: the /api/v4 routes for the agent engine and the evidence views built on it.
//
// Who may do what:
//   - the agent console (agents, jobs, events, findings, proposals, manual runs, approvals) is for managers only;
//   - the evidence views of one article or one case follow the existing access rules (mayAccess for an article through one of the viewer's
//     assignments, caseVisible for a case), so nobody sees an article or case of a client they are not on;
//   - the scheduled tick is for the host's service token only, and runs only when the intel_agents flag is on.
import { registry, describeAgent, enqueue, runJob, dueAgents, listJobs, listFindings, listProposals, readEvents, decideProposal, setFindingStatus, appendEvents, ACTIONS, KEYS, readJson, ORCH_VERSION } from "./orchestrator.js";
import { ALPHA_AGENTS, AGENT_FLAG, buildArticleIntel } from "./agents.js";
import { contradictionReport } from "./contradictions.js";
import { patientView } from "./graph.js";
import { caseReasoning } from "./reasoning.js";
import { buildIndex, search, expansions, byArticle, SEARCH_VERSION } from "./search.js";
import { policyOf, validatePolicy, PROVIDERS, GATEWAY_VERSION } from "./gateway.js";
import { qcRecords, qcPatterns, crossWorkflow, caseRisk, screeningRisk, submissionReadiness, ROOT_CAUSES, CASE_RISK_WEIGHTS, QC_INTEL_VERSION } from "./qc.js";
import { pairTable, emerging, specialTrends, topicMatches, validateTopic, literatureSection, literatureCsv, SIGNALS_VERSION, CONTEXT_NOTE } from "./signals.js";
import { paceOf, breachForecast, allocationSuggestions, simulate, recommendations, OPS_PLAN_VERSION } from "./ops-plan.js";
import { update } from "./orchestrator.js";
import { ORG_KEY, ORG_VERSION, emptyRegistry, validateOrg, validatePlatform, saveOrg, removeOrg, boundaryReport, onboarding, tenantConfig } from "../org.js";

export const AGENTS = registry(ALPHA_AGENTS);
const settingsOf = state => state.settings?.intel || {};
const autoApproveOf = state => (settingsOf(state).autoApprove || []).filter(a => ACTIONS[a]?.safe && !ACTIONS[a]?.consequential);
const SEV = { high:0, medium:1, low:2 };
const INDEX_CACHE = new Map();
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = n => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const isoDay = x => /^\d{4}-\d{2}-\d{2}$/.test(String(x || "")) ? String(x) : "";
// QC return rates per person over the last 26 weeks, for the screener factor of a QC priority.
function screenerStats(state, deps) {
  const recs = qcRecords(state, { from:daysAgo(182), clientOf:x => (x.provenance || x.number ? deps.caseClient?.(x) : deps.assignmentClient?.(x)) || "" });
  return new Map(qcPatterns(recs).people.map(p => [p.person, p]));
}
const hashIds = ids => { let h = 2166136261; for (const id of ids) for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };

// ctx: { state, viewer, email, manager, service, mayAccess, caseVisible, flagOn, json, bucket, deps, execute, busy }
export async function intelApi(request, path, ctx) {
  const { state, viewer, email, manager, json, bucket } = ctx;
  const method = request.method, url = new URL(request.url), q = url.searchParams;
  const body = method === "POST" ? await request.clone().json().catch(() => ({})) : {};
  const enabled = id => ctx.flagOn(state, "intel_agents") && ctx.flagOn(state, AGENT_FLAG[id] || "intel_agents");

  // ---- scheduled tick (service token) ----
  if (path === "/api/v4/tick") {
    if (!ctx.service) return json({ error:"Service token required." }, 403);
    if (!ctx.flagOn(state, "intel_agents")) return json({ ran:[], skipped:"intel_agents is off" });
    if (ctx.busy) return json({ ran:[], skipped:"a pull is running" });
    const jobs = await listJobs(bucket), due = dueAgents(AGENTS, jobs, { enabled }).slice(0, 2), ran = [];
    for (const agent of due) {
      const { job } = await enqueue(bucket, agent, { key:"tick:" + Math.floor(Date.now() / (agent.everyMinutes * 60000)), trigger:"tick", by:"scheduler" });
      const r = await runJob(bucket, agent, job, { state, deps:ctx.deps, bucket }, { worker:"tick", autoApprove:autoApproveOf(state) });
      for (const p of r.autoApproved || []) await ctx.runApproved(p, "policy:autoApprove");
      ran.push({ agent:agent.id, status:r.job?.status || (r.skipped ? "skipped" : "unknown"), findings:r.findings ?? 0, error:r.error || undefined });
    }
    return json({ ran });
  }
  if (!viewer) return json({ error:"Sign-in required." }, 401);

  // ---- evidence views (access rules of the article or case) ----
  let m = path.match(/^\/api\/v4\/article\/([^/]+)\/intel$/);
  if (m && method === "GET") {
    const pmid = decodeURIComponent(m[1]), article = state.articles?.[pmid];
    if (!article || !(state.assignments || []).some(a => a.pmid === pmid && ctx.mayAccess(state, viewer, a))) return json({ error:"Article not found." }, 404);
    let rec = (await readJson(bucket, KEYS.article(pmid), null)).value;
    if (!rec || q.get("fresh") === "1") rec = await buildArticleIntel({ pmid, article, revision:"live", deps:ctx.deps });
    const patient = q.get("patient");
    return json({ ...rec, ...(patient && rec.graph ? { view:patientView(rec.graph, patient) } : {}), document:{ ...rec.document, units:q.get("units") === "1" ? rec.document?.units : undefined } });
  }
  m = path.match(/^\/api\/v4\/case\/([^/]+)\/contradictions$/);
  if (m && method === "GET") {
    const c = (state.cases || []).find(x => x.id === decodeURIComponent(m[1]) || String(x.number) === decodeURIComponent(m[1]));
    if (!c || !ctx.caseVisible(state, viewer, c)) return json({ error:"Case not found." }, 404);
    const graph = c.pmid ? (await readJson(bucket, KEYS.article(c.pmid), null)).value?.graph || null : null;
    return json({ case:c.number || c.id, graphAvailable:Boolean(graph), ...contradictionReport({ data:c.data || {}, graph, patientId:c.provenance?.patientId || null }),
      note:"These are statements that cannot all be true. Nothing in the case was changed and no side was chosen." });
  }

  m = path.match(/^\/api\/v4\/case\/([^/]+)\/reasoning$/);
  if (m && method === "GET") {
    const c = (state.cases || []).find(x => x.id === decodeURIComponent(m[1]) || String(x.number) === decodeURIComponent(m[1]));
    if (!c || !ctx.caseVisible(state, viewer, c)) return json({ error:"Case not found." }, 404);
    const graph = c.pmid ? (await readJson(bucket, KEYS.article(c.pmid), null)).value?.graph || null : null;
    return json({ case:c.number || c.id, graphAvailable:Boolean(graph), ...caseReasoning(c.data || {}, { graph, patientId:c.provenance?.patientId || null }) });
  }
  // Evidence search over what this viewer can open. own=1 keeps only sentences about the article's own case.
  if (path === "/api/v4/search" && method === "GET") {
    const qtext = String(q.get("q") || "").trim().slice(0, 300); if (qtext.length < 2) return json({ error:"Type at least two characters." }, 400);
    const mine = (state.assignments || []).filter(a => !a.archived && ctx.mayAccess(state, viewer, a));
    const pmids = [...new Set(mine.map(a => a.pmid))].filter(id => state.articles?.[id]);
    const docs = [];
    for (const id of pmids) { const a = state.articles[id]; if (a.title) docs.push({ id:id + ":t", pmid:id, kind:"title", text:String(a.title) }); if (a.abstract) docs.push({ id:id + ":a", pmid:id, kind:"abstract", text:String(a.abstract).slice(0, 6000) }); }
    // Full-text passages from the evidence builder's records, for the newest articles first (bounded so one search stays quick).
    let withText = 0;
    for (const id of pmids.slice(-Math.min(400, pmids.length)).reverse()) {
      const rec = (await readJson(bucket, KEYS.article(id), null)).value; if (!rec?.document?.units?.length) continue; withText++;
      for (const u of rec.document.units) docs.push({ id:id + ":" + u.id, pmid:id, kind:u.table !== undefined ? "cell" : "sentence", text:u.text, section:u.section || "", context:u.context || "unclear", unitId:u.id });
    }
    // The index is kept for five minutes per set of searchable passages, so repeat searches skip the build (about 0.9 s at 20,000 articles).
    const key = docs.length + ":" + hashIds(pmids) + ":" + withText, hit = INDEX_CACHE.get(key);
    const index = hit && Date.now() - hit.at < 300000 ? hit.index : buildIndex(docs);
    if (!hit || hit.index !== index) { INDEX_CACHE.set(key, { index, at:Date.now() }); while (INDEX_CACHE.size > 6) INDEX_CACHE.delete(INDEX_CACHE.keys().next().value); }
    const map = expansions(ctx.deps.dictionaryGroups ? ctx.deps.dictionaryGroups([...new Set(mine.map(a => a.portfolio))]) : []);
    const hits = search(index, qtext, { map, limit:Math.min(200, Number(q.get("limit")) || 60), contexts:q.get("own") === "1" ? ["original"] : null });
    const titled = r => ({ ...r, title:String(state.articles[r.pmid]?.title || "").slice(0, 300) });
    return json({ version:SEARCH_VERSION, query:qtext, searched:{ articles:pmids.length, withFullText:withText, passages:docs.length }, articles:byArticle(hits).slice(0, 50).map(titled),
      note:"Ranked by words and listed synonyms, not by meaning. A missing hit is not proof that the article does not mention it." });
  }

  // ---- 4.0 RC: readiness before approval (the case's own access rules) ----
  m = path.match(/^\/api\/v4\/case\/([^/]+)\/readiness$/);
  if (m && method === "GET") {
    const c = (state.cases || []).find(x => x.id === decodeURIComponent(m[1]) || String(x.number) === decodeURIComponent(m[1]));
    if (!c || !ctx.caseVisible(state, viewer, c)) return json({ error:"Case not found." }, 404);
    const rec = c.pmid ? (await readJson(bucket, KEYS.article(c.pmid), null)).value : null, graph = rec?.graph || null, patientId = c.provenance?.patientId || null;
    const chk = ctx.deps.caseChecks(c), contradictions = contradictionReport({ data:c.data || {}, graph, patientId }).items, reasoning = caseReasoning(c.data || {}, { graph, patientId });
    const readiness = submissionReadiness({ data:c.data || {}, checks:chk.checks, literature:chk.literature, contradictions, reasoning, qcFlags:c.qc?.flags || [] });
    // The screener factor names a person's QC history, so only managers see it.
    const screener = manager ? screenerStats(state, ctx.deps).get(c.screener || c.createdBy || "") || null : null;
    const risk = caseRisk({ checks:chk.checks, contradictions, serious:chk.class.serious, listedness:chk.class.listedness, special:chk.special, priorReturns:c.qc?.rounds || 0, screener, documentLevel:rec?.document?.confidence?.level || null });
    return json({ case:c.number || c.id, readiness, qcPriority:{ ...risk, weights:CASE_RISK_WEIGHTS, note:"Orders QC work. It does not change the QC sampling policy and nothing is skipped because of it." } });
  }
  // ---- 4.0 RC: drug-event counts, emerging patterns and special situations over the cases this viewer may open ----
  if (path === "/api/v4/signals" && method === "GET") {
    const client = String(q.get("client") || ""), from = isoDay(q.get("from")), to = isoDay(q.get("to"));
    const items = ctx.deps.signalItems(c => ctx.caseVisible(state, viewer, c)).filter(it => !client || it.client === client);
    return json({ version:SIGNALS_VERSION, cases:items.length, pairs:pairTable(items, { from, to, seriousUnlistedOnly:q.get("su") === "1", limit:Math.min(500, Number(q.get("limit")) || 200) }),
      emerging:emerging(items, { today:today() }), special:specialTrends(items, { today:today() }), note:CONTEXT_NOTE,
      register:ctx.flagOn(state, "signal_register") ? "To open a signal review, promote the pair from Insights; a medical reviewer of the client or a manager decides it." : null });
  }

  // ---- the agent console: managers only ----
  if (!manager) return json({ error:"Manager access required." }, 403);

  // ---- organisations, client onboarding and tenant configuration (4.0 Stable). Recording an organisation moves and hides nothing. ----
  if (path === "/api/v4/orgs" && method === "GET") {
    const registry = (await readJson(bucket, ORG_KEY, null)).value || emptyRegistry();
    return json({ version:ORG_VERSION, registry, boundary:boundaryReport(state, registry),
      clients:(state.clients || []).map(c => ({ id:c.id, name:c.name, ready:Boolean(onboarding(state, c)?.ready) })) });
  }
  if (path === "/api/v4/orgs" && method === "POST") {
    let registry = (await readJson(bucket, ORG_KEY, null)).value || emptyRegistry();
    // Once platform managers are named, only they may change the organisations.
    if ((registry.platform || []).length && !registry.platform.includes(String(email || "").toLowerCase())) return json({ error:"Only a platform manager can change organisations." }, 403);
    if (body.action === "remove") {
      const id = String(body.id || "");
      if (!(registry.organisations || []).some(o => o.id === id)) return json({ error:"Organisation not found." }, 404);
      registry = removeOrg(registry, id); await ctx.saveOrgs(registry, "removed", id, {});
    } else if (body.action === "platform") {
      const r = validatePlatform(body.people); if (r.error) return json({ error:r.error }, 400);
      if (r.platform.length && !r.platform.includes(String(email || "").toLowerCase())) return json({ error:"Include yourself, so someone can still change organisations." }, 400);
      registry = { ...registry, platform:r.platform }; await ctx.saveOrgs(registry, "platform", "Platform managers", { people:r.platform });
    } else {
      const r = validateOrg(body.org || body, state); if (r.error) return json({ error:r.error }, 400);
      registry = saveOrg(registry, r.org); await ctx.saveOrgs(registry, "saved", r.org.name, r.org);
    }
    return json({ ok:true, registry, boundary:boundaryReport(state, registry) });
  }
  if (path === "/api/v4/onboarding" && method === "GET") {
    const id = q.get("client");
    if (id) { const ob = onboarding(state, id); return ob ? json(ob) : json({ error:"Client not found." }, 404); }
    return json({ clients:(state.clients || []).map(c => onboarding(state, c)) });
  }
  if (path === "/api/v4/tenant" && method === "GET") {
    const cfg = tenantConfig(state, q.get("client") || "", { flags:ctx.flagList || [] });
    return cfg ? json(cfg) : json({ error:"Client not found." }, 404);
  }
  // ---- 4.0 RC: QC priorities, patterns, safety topics, the literature section and the operations plan (managers) ----
  if (path === "/api/v4/qc/priorities" && method === "GET") {
    const stats = screenerStats(state, ctx.deps), out = [];
    for (const a of (state.assignments || []).filter(x => !x.archived && x.qc?.status === "pending").slice(0, 500)) {
      const ai = await ctx.deps.articleIntel(a.pmid), art = state.articles?.[a.pmid] || {};
      const r = screeningRisk({ decision:a.disposition?.value || "", eventTerms:(art.events || []).length, suspectedLinks:ai.links || 0, priorReturns:(a.history || []).filter(h => /^QC returned/.test(h.note || "")).length,
        screener:stats.get(a.disposition?.by || a.reviewer || "") || null, documentLevel:ai.level, fullText:Boolean(art.fullTextKey) });
      out.push({ kind:"screening", id:a.id, pmid:a.pmid, title:String(art.title || "").slice(0, 200), decision:a.disposition?.value || "", holder:a.qc?.reviewer || "", ...r });
    }
    for (const c of (state.cases || []).filter(x => !x.archived && x.stage === "qc")) {
      const rec = c.pmid ? (await readJson(bucket, KEYS.article(c.pmid), null)).value : null, chk = ctx.deps.caseChecks(c);
      const contradictions = contradictionReport({ data:c.data || {}, graph:rec?.graph || null, patientId:c.provenance?.patientId || null }).items;
      const r = caseRisk({ checks:chk.checks, contradictions, serious:chk.class.serious, listedness:chk.class.listedness, special:chk.special, priorReturns:c.qc?.rounds || 0, screener:stats.get(c.screener || c.createdBy || "") || null, documentLevel:rec?.document?.confidence?.level || null });
      out.push({ kind:"case", id:c.id, number:c.number || "", pmid:c.pmid || "", holder:c.assignee || "", ...r });
    }
    out.sort((a, b) => b.score - a.score);
    return json({ version:QC_INTEL_VERSION, items:out.slice(0, 500), total:out.length, counts:{ high:out.filter(x => x.level === "high").length, medium:out.filter(x => x.level === "medium").length, low:out.filter(x => x.level === "low").length },
      note:"An order for QC work, from fixed rules with the points shown. It does not change who is sampled for QC and nothing is skipped because of it." });
  }
  if (path === "/api/v4/qc/patterns" && method === "GET") {
    const weeks = Math.max(1, Math.min(52, Number(q.get("weeks")) || 12)), from = daysAgo(weeks * 7), to = today();
    const recs = qcRecords(state, { from, to, clientOf:x => (x.provenance || x.number ? ctx.deps.caseClient?.(x) : ctx.deps.assignmentClient?.(x)) || "" });
    const names = new Map((state.profiles || []).map(p => [p.email, p.name || p.email]));
    const pat = qcPatterns(recs, { minSample:Math.max(5, Number(q.get("min")) || 10) });
    return json({ from, to, weeks, ...pat, people:pat.people.map(p => ({ ...p, name:names.get(p.person) || p.person })), crossWorkflow:crossWorkflow(state, { from, to }), rootCauses:ROOT_CAUSES });
  }
  if (path === "/api/v4/topics" && method === "GET") return json({ topics:(await readJson(bucket, KEYS.topics, { topics:[] })).value?.topics || [], clients:(state.clients || []).map(c => ({ id:c.id, name:c.name })) });
  if (path === "/api/v4/topics" && method === "POST") {
    const v = validateTopic(body.topic || body, state.clients || []); if (!v.ok) return json({ error:v.errors.join(" ") }, 400);
    const id = String(body.id || body.topic?.id || ""); let saved = null;
    await update(bucket, KEYS.topics, { topics:[] }, data => {
      const at = new Date().toISOString(), old = id ? data.topics.find(t => t.id === id) : null;
      if (id && !old) { saved = null; return false; }
      if (old) { Object.assign(old, v.topic, { updatedBy:email, updatedAt:at }); saved = old; }
      else { saved = { id:"t_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), ...v.topic, since:today(), createdBy:email, createdAt:at }; data.topics.unshift(saved); data.topics = data.topics.slice(0, 200); }
    });
    if (!saved) return json({ error:"Topic not found." }, 404);
    await ctx.saveTopic(saved, id ? "updated" : "created");
    return json({ topic:saved });
  }
  m = path.match(/^\/api\/v4\/topics\/([^/]+)\/matches$/);
  if (m && method === "GET") {
    const t = ((await readJson(bucket, KEYS.topics, { topics:[] })).value?.topics || []).find(x => x.id === decodeURIComponent(m[1])); if (!t) return json({ error:"Topic not found." }, 404);
    const days = Math.max(1, Math.min(365, Number(q.get("days")) || 30));
    const matches = topicMatches(t, ctx.deps.topicDocs({ days }), { dictionary:ctx.deps.dictionaryGroups(ctx.deps.portfoliosOf(t.client)) });
    return json({ topic:t, days, matches:matches.slice(0, 300), total:matches.length, note:"Whole-phrase matches of the topic's terms and their listed synonyms in titles and abstracts. A missing match is not proof that no article mentions the topic." });
  }
  if (path === "/api/v4/aggregate/literature" && method === "GET") {
    const client = String(q.get("client") || ""), product = String(q.get("product") || "").trim().toLowerCase(), from = isoDay(q.get("from")), to = isoDay(q.get("to"));
    if (!(state.clients || []).some(c => c.id === client)) return json({ error:"Choose a client." }, 400);
    if (!from || !to || from > to) return json({ error:"Give the reporting period as from and to dates (YYYY-MM-DD)." }, 400);
    const sec = literatureSection(ctx.deps.signalItems(), ctx.deps.periodArticles(client, from, to), { client, product, from, to });
    if (q.get("format") === "csv") return new Response("\ufeff" + literatureCsv(sec), { headers:{ "Content-Type":"text/csv; charset=utf-8", "Cache-Control":"private, no-store", "Content-Disposition":'attachment; filename="literature-section-' + from + '-' + to + '.csv"' } });
    return json(sec);
  }
  if (path === "/api/v4/ops/plan" && method === "GET") {
    const plan = ctx.deps.planInputs(), pace = paceOf(state.assignments || [], { today:today() });
    const late = breachForecast(plan.items, { today:today(), pace });
    const suggestions = allocationSuggestions(plan.items, plan.people, { today:today(), pace, canScreen:plan.canScreen, late:late.items, limit:50 });
    const away = String(q.get("away") || "").split(",").map(x => x.trim().toLowerCase()).filter(Boolean);
    const sim = { now:simulate(plan.items, plan.people, { pace }), whatIf:simulate(plan.items, plan.people, { pace, add:Math.max(0, Math.min(20, Number(q.get("add")) || 0)), away }) };
    const open = (await listFindings(bucket)).filter(f => f.status === "open");
    const names = new Map((state.profiles || []).map(p => [p.email, p.name || p.email]));
    return json({ version:OPS_PLAN_VERSION, pace:{ days:pace.days, teamMedianPerDay:Math.round(pace.median * 10) / 10, people:[...pace.rates].map(([e, r]) => ({ email:e, name:names.get(e) || e, perDay:Math.round(r * 10) / 10 })).sort((a, b) => b.perDay - a.perDay) },
      late, suggestions, simulation:sim, recommendations:recommendations({ late:late.items, suggestions, emerging:open.filter(f => f.kind === "emerging_pattern"), qcHigh:0 }),
      note:"Suggestions only. A move happens when a manager approves the operations watch's proposal, through the existing reassignment step." });
  }
  if (path === "/api/v4/overview" && method === "GET") {
    const [jobs, findings, proposals] = await Promise.all([listJobs(bucket), listFindings(bucket), listProposals(bucket)]);
    const open = findings.filter(f => f.status === "open");
    return json({ version:ORCH_VERSION, scheduled:ctx.flagOn(state, "intel_agents"), autoApprove:autoApproveOf(state),
      agents:[...AGENTS.values()].map(a => ({ ...describeAgent(a), enabled:enabled(a.id), lastJob:jobs.find(j => j.agent === a.id) || null, openFindings:open.filter(f => f.agent === a.id).length })),
      counts:{ openFindings:open.length, high:open.filter(f => f.severity === "high").length, awaitingApproval:proposals.filter(p => p.status === "proposed").length, failedJobs:jobs.filter(j => j.status === "failed" || j.status === "dead").length } });
  }
  if (path === "/api/v4/jobs" && method === "GET") { const agent = q.get("agent"); return json({ jobs:(await listJobs(bucket)).filter(j => !agent || j.agent === agent).slice(0, Number(q.get("limit")) || 100) }); }
  if (path === "/api/v4/events" && method === "GET") return json({ events:await readEvents(bucket, { days:Number(q.get("days")) || 2, type:q.get("type") || "", agent:q.get("agent") || "", limit:Math.min(2000, Number(q.get("limit")) || 300) }) });
  if (path === "/api/v4/findings" && method === "GET") {
    const st = q.get("status") || "open", agent = q.get("agent"), kind = q.get("kind");
    const list = (await listFindings(bucket)).filter(f => (st === "all" || f.status === st) && (!agent || f.agent === agent) && (!kind || f.kind === kind))
      .sort((a, b) => (SEV[a.severity] ?? 3) - (SEV[b.severity] ?? 3) || (a.lastSeen < b.lastSeen ? 1 : -1));
    return json({ findings:list.slice(0, Math.min(1000, Number(q.get("limit")) || 200)), total:list.length });
  }
  m = path.match(/^\/api\/v4\/findings\/([^/]+)$/);
  if (m && method === "POST") {
    try { return json({ finding:await setFindingStatus(bucket, decodeURIComponent(m[1]), body.status, email, body.note || "") }); }
    catch (e) { return json({ error:e.message }, e.status || 500); }
  }
  if (path === "/api/v4/proposals" && method === "GET") { const st = q.get("status") || "proposed"; return json({ proposals:(await listProposals(bucket)).filter(p => st === "all" || p.status === st).slice(0, 300) }); }
  m = path.match(/^\/api\/v4\/proposals\/([^/]+)$/);
  if (m && method === "POST") {
    try { return json({ proposal:await decideProposal(bucket, decodeURIComponent(m[1]), body.decision, email, ctx.execute) }); }
    catch (e) { return json({ error:e.message }, e.status || 500); }
  }
  if (path === "/api/v4/policy" && method === "POST") {
    // Only actions marked safe (idempotent, remove nothing) and not consequential can be approved in advance. Everything else always waits.
    const asked = Array.isArray(body.autoApprove) ? body.autoApprove.map(String) : [];
    const refused = asked.filter(a => !ACTIONS[a] || !ACTIONS[a].safe || ACTIONS[a].consequential);
    if (refused.length) return json({ error:"These actions always need a manager's approval: " + refused.join(", ") + "." }, 400);
    await ctx.savePolicy([...new Set(asked)]);
    return json({ autoApprove:[...new Set(asked)], by:email });
  }
  if (path === "/api/v4/gateway" && method === "GET") return json({ version:GATEWAY_VERSION, providers:PROVIDERS, policy:policyOf(state), clients:(state.clients || []).map(c => ({ id:c.id, name:c.name })) });
  if (path === "/api/v4/gateway" && method === "POST") {
    const v = validatePolicy(body.policy || body, state); if (!v.ok) return json({ error:v.errors.join("; ") }, 400);
    await ctx.saveGateway(v.policy); return json({ policy:v.policy });
  }
  if (path === "/api/v4/run" && method === "POST") {
    const agent = AGENTS.get(String(body.agent || "")); if (!agent) return json({ error:"Choose an agent: " + [...AGENTS.keys()].join(", ") + "." }, 400);
    if (ctx.busy && !["quality", "operations", "signals"].includes(agent.id)) return json({ error:"A pull is running. This agent waits until it ends so it does not slow the pull." }, 409);
    const input = body.pmid ? { pmid:String(body.pmid) } : {};
    const { job, created } = await enqueue(bucket, agent, { key:"manual:" + email + ":" + JSON.stringify(input) + ":" + Math.floor(Date.now() / 60000), trigger:"manual", by:email, input });
    if (!created) return json({ job, note:"The same run is already queued or running." }, 202);
    const r = await runJob(bucket, agent, job, { state, deps:ctx.deps, bucket }, { worker:"manual:" + email, autoApprove:autoApproveOf(state) });
    for (const p of r.autoApproved || []) await ctx.runApproved(p, "policy:autoApprove");
    return json(r);
  }
  return json({ error:"Not found." }, 404);
}

// The actions a proposal can run. Route actions go through the existing endpoint as the approving manager, so the endpoint's own checks,
// audit entry and idempotency apply; nothing here bypasses them.
export function makeExecutor({ callRoute, bucket, state, deps }) {
  return async (action, params, by) => {
    const a = ACTIONS[action]; if (!a) throw new Error("Unknown action " + action);
    if (a.route) {
      const res = await callRoute(a.route, params, by);
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || "The action returned " + res.status);
      return { route:a.route, status:res.status, response:summarise(out) };
    }
    if (action === "article.extract") {
      const article = state.articles?.[params.pmid]; if (!article) throw new Error("Article not found.");
      const rec = await buildArticleIntel({ pmid:params.pmid, article, revision:"manual", deps });
      await bucket.put(KEYS.article(params.pmid), JSON.stringify(rec), { httpMetadata:{ contentType:"application/json" } });
      return { built:params.pmid };
    }
    if (action === "review.attention") { await appendEvents(bucket, [{ at:new Date().toISOString(), type:"attention.requested", by, subject:params.subject }]); return { noted:true }; }
    throw new Error("No executor for " + action);
  };
}
const summarise = o => JSON.parse(JSON.stringify(o, (k, v) => Array.isArray(v) && v.length > 20 ? v.slice(0, 20) : v));
