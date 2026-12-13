// LiteraSift 4.0 Alpha: document intelligence, the patient-scoped clinical graph, contradiction checks, the agent engine (permissions,
// limits, retries, leases, approvals) and the /api/v4 routes with their access rules. Synthetic data only; no network.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileBucket } from "../server/storage.mjs";
import { MANAGER, SCREENER, SCREENER2, makeEnv, fakeNcbi, withFetch } from "./helpers.mjs";
import { parseStructure, citationContext, detectLanguage, analyseDocument, tableGrid, parseXml } from "../worker/modules/intel/doc-intel.js";
import { buildArticleGraph, validateGraph, patientView } from "../worker/modules/intel/graph.js";
import { caseContradictions, contradictionReport } from "../worker/modules/intel/contradictions.js";
import * as O from "../worker/modules/intel/orchestrator.js";
import { FLAGS } from "../worker/modules/flags.js";

const JATS = `<?xml version="1.0"?><article xml:lang="en"><front><article-meta><article-id pub-id-type="pmid">111</article-id><article-id pub-id-type="doi">10.1/x</article-id>
<title-group><article-title>Hepatitis after drug X: a case report</article-title></title-group></article-meta></front>
<body><sec><title>Introduction</title><p>Liver injury with drug X has been reported before [<xref ref-type="bibr" rid="r1">1</xref>]. Smith et al. described two cases.</p></sec>
<sec><title>Case presentation</title><p>We report a 54-year-old woman who developed jaundice 12 days after starting drug X. Dr. Rao stopped drug X and she recovered.</p>
<table-wrap id="t1"><label>Table 1</label><caption><p>Laboratory values</p></caption><table><thead><tr><th rowspan="2">Test</th><th colspan="2">Value</th></tr><tr><th>Day 1</th><th>Day 12</th></tr></thead>
<tbody><tr><td>ALT (U/L)</td><td>30</td><td>890</td></tr><tr><td>Bilirubin</td><td>0.8</td><td>6.1</td></tr></tbody></table><table-wrap-foot><fn><p>ALT, alanine aminotransferase.</p></fn></table-wrap-foot></table-wrap>
<supplementary-material id="s1"><label>Supplementary Table S1</label><caption><p>All patients</p></caption><media xlink:href="s1.xlsx" mimetype="application"/></supplementary-material></sec>
<sec><title>Discussion</title><p>Drug-induced liver injury is common in general.</p></sec></body>
<back><fn-group><fn id="fn1"><p>Consent was obtained.</p></fn></fn-group><ref-list><ref id="r1"><label>1</label><mixed-citation><person-group><name><surname>Smith</surname></name></person-group> (2019). Liver injury with drug X. <source>J Hep</source>. <pub-id pub-id-type="pmid">999</pub-id></mixed-citation></ref></ref-list></back></article>`;

test("document intelligence: sections, citation context, tables with headers, references, supplementary files, language and quality", () => {
  const s = parseStructure(JATS);
  assert.equal(s.title, "Hepatitis after drug X: a case report");
  assert.deepEqual(s.sections.map(x => x.path), ["Introduction", "Case presentation", "Discussion"]);
  const sentences = s.sections.flatMap(x => x.paragraphs.flatMap(p => p.sentences));
  const ctx = t => sentences.find(x => x.text.includes(t)).context;
  assert.equal(ctx("has been reported"), "cited", "a sentence that cites another paper is not this article's case");
  assert.equal(ctx("Smith et al."), "cited");
  assert.equal(ctx("We report a 54-year-old"), "original");
  assert.equal(ctx("Dr. Rao stopped"), "original", "an abbreviation does not split the sentence");
  assert.equal(ctx("common in general"), "background");
  assert.equal(s.references.length, 1); assert.equal(s.references[0].pmid, "999");
  assert.equal(s.supplementary.length, 1); assert.equal(s.supplementary[0].downloaded, false);
  assert.ok(s.footnotes.some(f => /Consent/.test(f.text)));
  const t = s.tables[0];
  assert.equal(t.quality.headerRows, 2); assert.equal(t.quality.columns, 3); assert.equal(t.quality.raggedRows, 0);
  const alt = t.cells.find(c => c.rowLabel === "ALT (U/L)" && c.text === "890");
  assert.ok(alt, "a value cell keeps its row label"); assert.match(alt.header, /Value.*Day 12/, "a value cell keeps every header above it, spans expanded");
  assert.match(t.footnotes.map(f => f.text).join(" "), /alanine aminotransferase/);
  assert.equal(citationContext("Previous reports (Lee 2018) described this.", "Discussion").context, "cited");
  assert.equal(detectLanguage("El paciente presentó una reacción grave después de la administración del fármaco y fue hospitalizado en el servicio").language, "es");
  assert.equal(detectLanguage("").language, "unknown");
  const a = analyseDocument({ xml:JATS, abstract:"A case.", docId:"111" });
  assert.ok(a.units.some(u => u.table !== undefined), "table cells are evidence units"); assert.ok(a.units.every(u => u.id && u.text !== undefined));
  assert.ok(a.confidence.issues.some(i => i.code === "supplement_unread"));
  const none = analyseDocument({ xml:null, abstract:"" });
  assert.equal(none.confidence.level, "low"); assert.ok(none.confidence.issues.some(i => i.code === "no_full_text"));
});

const extraction = () => ({ version:"clinical-extraction/2", pmid:"111", reporters:[{ name:"Rao", qualification:"physician" }], source:{ articleRevision:"rev1" },
  patients:[
    { id:"P1", label:"Patient 1", descriptor:{ age:54, ageUnit:"years", sex:"female" }, units:["u1", "u2"], evidence:[{ unitId:"u1", text:"54-year-old woman" }],
      drugs:[{ name:"Drug X", normalized:"drug x", role:"suspect", mentions:[{ unitId:"u1", sentence:"after starting drug X" }], start:{ day:0, text:"day 0", unitId:"u1" } },
             { name:"Paracetamol", normalized:"paracetamol", role:"concomitant", mentions:[{ unitId:"u2", sentence:"also took paracetamol" }] }],
      events:[{ id:"P1:e1", term:"jaundice", category:"ae", verbatim:"jaundice", mentions:[{ unitId:"u1", sentence:"developed jaundice" }], onset:{ day:12, unitId:"u1" }, outcome:{ text:"recovered", unitId:"u2" } },
              { id:"P1:e2", term:"rash", category:"ae", status:"negated", mentions:[{ unitId:"u2" }] }] },
    { id:"P2", label:"Patient 2", descriptor:{ age:30 }, units:["u3"], evidence:[{ unitId:"u3" }],
      drugs:[{ name:"Drug X", normalized:"drug x", role:"suspect", mentions:[{ unitId:"u3" }] }], events:[{ id:"P2:e1", term:"nausea", category:"ae", mentions:[{ unitId:"u3" }] }] }] });

test("clinical graph: patient-scoped entities, drug-event kinds, temporal links, negated events left out, isolation check", () => {
  const g = buildArticleGraph(extraction(), { id:"111", title:"Hepatitis" });
  assert.equal(g.validation.ok, true, g.validation.errors.join("; ")); assert.equal(g.isolation.ok, true);
  assert.equal(g.counts.patients, 2);
  assert.ok(!g.nodes.some(n => n.label === "rash"), "a negated event is not an event");
  const de = g.edges.filter(e => e.type === "drug_event");
  const kindOf = (drug, ev) => de.find(e => e.from === drug && e.to === ev).kind;
  assert.equal(kindOf("P1:drug:drug-x", "P1:ev:p1-e1"), "suspected");
  assert.equal(kindOf("P1:drug:paracetamol", "P1:ev:p1-e1"), "uncertain", "a concomitant drug never named with the event is not linked to it");
  const tmp = g.edges.find(e => e.type === "temporal" && e.kind === "onset_after_start"); assert.equal(tmp.days, 12);
  assert.ok(!g.edges.some(e => { const a = g.nodes.find(n => n.id === e.from), b = g.nodes.find(n => n.id === e.to); return a.patient && b.patient && a.patient !== b.patient; }), "no edge joins two patients");
  const v = patientView(g, "P2"); assert.ok(v.nodes.every(n => n.patient === "P2")); assert.ok(v.nodes.length >= 3);
  // Evidence of patient 2 attached to patient 1 is caught.
  const bad = extraction(); bad.patients[0].events[0].mentions.push({ unitId:"u3", sentence:"nausea" });
  const g2 = buildArticleGraph(bad, { id:"111" });
  assert.equal(g2.isolation.ok, false); assert.equal(g2.isolation.issues[0].kind, "evidence_of_other_patient");
  assert.equal(validateGraph({ nodes:[{ id:"x", type:"product", evidence:[] }], edges:[] }).ok, false, "a patient-level entity needs a patient");
});

test("contradictions: inside a case and between a case and its article, both sides named, nothing changed", () => {
  const data = { patient:{ age:{ value:"54" }, age_group:{ value:"Child" }, sex:{ value:"Male" } },
    products:[{ name:{ value:"Drug X" }, role:"suspect", action_taken:{ value:"Dose not changed" }, dechallenge:{ value:"Positive" }, start_date:{ value:"2026-02-10" } }],
    events:[{ verbatim:{ value:"jaundice" }, onset_date:{ value:"2026-02-01" }, outcome:{ value:"Recovered" }, seriousness_basis:{ value:"Death" } }] };
  const before = JSON.stringify(data);
  const codes = caseContradictions(data).map(x => x.code);
  for (const c of ["action_vs_stop", "suspect_after_onset", "recovered_but_death", "age_vs_group"]) assert.ok(codes.includes(c), c + " in " + codes.join(","));
  const g = buildArticleGraph(extraction(), { id:"111" });
  const r = contradictionReport({ data, graph:g, patientId:"P1" });
  assert.ok(r.items.some(x => x.code === "sex_vs_article"), "the case says male, the article's patient is female");
  assert.equal(r.items[0].severity, "critical", "the most severe comes first");
  assert.ok(r.items.every(x => x.sides.length === 2 && x.sides.every(s => s.where && s.field !== undefined)));
  assert.equal(JSON.stringify(data), before, "the case is not changed");
  assert.equal(contradictionReport({ data:{ products:[], events:[] } }).items.length, 0);
});

const bucketOf = async () => new FileBucket((await mkdtemp(join(tmpdir(), "ls-v4-"))) + "/o");

test("agent engine: idempotent jobs, leases, retries with backoff then dead, execution limits, declared permissions and audit events", async () => {
  const bucket = await bucketOf();
  let calls = 0;
  const reg = O.registry([
    { id:"ok", actions:["evidence.retry"], limits:{ maxItems:3 }, run:async ({ budget }) => { const findings = []; for (let i = 0; i < 10; i++) { if (!budget.take()) break; findings.push({ kind:"k", subject:{ type:"t", id:String(i) } }); } return { findings }; } },
    { id:"flaky", actions:[], limits:{ maxAttempts:2, backoffMs:0 }, run:async () => { calls++; throw new Error("boom " + calls); } },
    { id:"greedy", actions:["evidence.retry"], run:async () => ({ findings:[], proposals:[{ action:"run.repair", params:{ runId:"r1" } }, { action:"evidence.retry", params:{ runId:"r1" }, reason:"retry" }] }) },
  ]);
  assert.throws(() => O.registry([{ id:"x", actions:["delete.everything"], run:() => {} }]), /unknown action/, "an agent cannot declare an action outside the catalogue");
  const a = await O.enqueue(bucket, reg.get("ok"), { key:"same" }), b = await O.enqueue(bucket, reg.get("ok"), { key:"same" });
  assert.equal(a.created, true); assert.equal(b.created, false); assert.equal(a.job.id, b.job.id, "the same key gives the same job");
  // The item limit stops the run; what was found before it is kept and nothing is resolved by a partial view.
  const r = await O.runJob(bucket, reg.get("ok"), a.job, { state:{} });
  assert.equal(r.job.status, "succeeded"); assert.equal(r.job.usage.limit, "items");
  assert.equal((await O.runJob(bucket, reg.get("ok"), a.job, { state:{} })).skipped, true, "a finished job is not run twice");
  // Failures retry, then the job is dead.
  const f = (await O.enqueue(bucket, reg.get("flaky"), { key:"f" })).job;
  assert.equal((await O.runJob(bucket, reg.get("flaky"), f, {})).job.status, "failed");
  assert.equal((await O.runJob(bucket, reg.get("flaky"), f, {})).job.status, "dead");
  assert.equal((await O.runJob(bucket, reg.get("flaky"), f, {})).skipped, true);
  // An undeclared action is refused and recorded; a declared one becomes a proposal.
  const g = (await O.enqueue(bucket, reg.get("greedy"), { key:"g" })).job, gr = await O.runJob(bucket, reg.get("greedy"), g, {});
  assert.deepEqual(gr.proposals.map(p => p.action), ["evidence.retry"]);
  const events = await O.readEvents(bucket, { days:1 });
  assert.ok(events.some(e => e.type === "permission.denied" && e.action === "run.repair"));
  for (const t of ["job.queued", "job.started", "job.succeeded", "job.failed", "job.dead", "limit.reached", "proposal.created", "finding.raised"]) assert.ok(events.some(e => e.type === t), t);
});

test("agent engine: a lease stops two workers running one job; findings resolve when no longer raised, a dismissal holds", async () => {
  const bucket = await bucketOf();
  let raise = ["a", "b"], release;
  const gate = new Promise(r => { release = r; });
  const slow = { id:"slow", run:async () => { await gate; return { findings:[] }; } };
  const reg = O.registry([slow, { id:"watch", run:async () => ({ findings:raise.map(id => ({ kind:"k", severity:"low", subject:{ type:"t", id } })) }) }]);
  const job = (await O.enqueue(bucket, reg.get("slow"))).job;
  const first = O.runJob(bucket, reg.get("slow"), job, {}, { worker:"w1" });
  await new Promise(r => setTimeout(r, 30));
  assert.equal((await O.runJob(bucket, reg.get("slow"), job, {}, { worker:"w2" })).skipped, true, "the second worker does not take a leased job");
  release(); assert.equal((await first).job.status, "succeeded");
  const run = async () => O.runJob(bucket, reg.get("watch"), (await O.enqueue(bucket, reg.get("watch"), { key:String(Math.random()) })).job, {});
  await run();
  let all = await O.listFindings(bucket); assert.equal(all.filter(f => f.status === "open").length, 2);
  const b = all.find(f => f.subject.id === "b");
  await O.setFindingStatus(bucket, b.id, "dismissed", MANAGER, "known");
  raise = ["b"]; await run();
  all = await O.listFindings(bucket);
  assert.equal(all.find(f => f.subject.id === "a").status, "resolved", "a finding no longer raised is resolved and kept");
  assert.equal(all.find(f => f.subject.id === "b").status, "dismissed", "a dismissal holds while the finding keeps being raised");
  assert.equal(all.find(f => f.subject.id === "b").occurrences, 2);
});

test("proposals: only a manager's approval runs an action; consequential or unsafe actions are never approved by policy", async () => {
  const bucket = await bucketOf(), ran = [];
  const agent = O.registry([{ id:"s", actions:["evidence.retry", "review.attention"], run:async () => ({}) }]).get("s");
  const made = await O.propose(bucket, agent, [{ action:"evidence.retry", params:{ runId:"r1", extra:"dropped" } }, { action:"review.attention", params:{ subject:"x" } }], { autoApprove:["evidence.retry", "review.attention"] });
  assert.equal(made.find(p => p.action === "evidence.retry").status, "approved", "a safe action on the policy list is approved by policy");
  assert.equal(made.find(p => p.action === "review.attention").status, "proposed", "an action not marked safe always waits");
  assert.deepEqual(made[0].params, { runId:"r1" }, "only the action's declared parameters are kept");
  assert.equal((await O.propose(bucket, agent, [{ action:"evidence.retry", params:{ runId:"r1" } }])).length, 0, "an open proposal is not duplicated");
  const p = made.find(x => x.action === "review.attention");
  const done = await O.decideProposal(bucket, p.id, "approve", MANAGER, async (action, params, by) => { ran.push([action, params, by]); return { fine:true }; });
  assert.equal(done.status, "executed"); assert.deepEqual(ran, [["review.attention", { subject:"x" }, MANAGER]], "the action runs as the approving manager");
  await assert.rejects(O.decideProposal(bucket, p.id, "approve", MANAGER, async () => ({})), /already/);
  const [q] = await O.propose(bucket, agent, [{ action:"evidence.retry", params:{ runId:"r2" } }]);
  const failed = await O.decideProposal(bucket, q.id, "approve", MANAGER, async () => { throw new Error("route said no"); });
  assert.equal(failed.status, "failed"); assert.match(failed.result.error, /route said no/);
});

const now = new Date().toISOString();
const seed = () => ({
  profiles:[{ email:MANAGER, name:"Boss", role:"manager", active:true }, { email:SCREENER, name:"Asha", role:"reviewer", active:true, capacity:1 }, { email:SCREENER2, name:"Ravi", role:"reviewer", active:true }],
  clients:[{ id:"c1", name:"Acme" }], watches:[{ portfolio:"Acme", molecule:"zinc", query:"zinc", client:"c1" }, { portfolio:"Acme", molecule:"iron", query:"", client:"c1" }],
  runs:[{ id:"run1", portfolio:"Acme", molecule:"zinc", from:"2026-12-01", to:"2026-12-07", time:new Date(Date.now() - 2 * 3600000).toISOString(), coverage:"partial", status:"Imported", gaps:[{ from:"2026-12-03", to:"2026-12-03", state:"failed" }], ids:["111"], recon:{ missing:2 } }],
  articles:{ "111":{ id:"111", title:"Hepatitis after drug X", abstract:"A 54-year-old woman developed jaundice after drug X." }, "112":{ id:"112", title:"Second", abstract:"Synthetic." } },
  assignments:[{ id:"a1", pmid:"111", portfolio:"Acme", molecules:["zinc"], reviewer:SCREENER, status:"Pending", ird:"2026-12-01", dueAt:"2026-12-02" }, { id:"a2", pmid:"112", portfolio:"Acme", molecules:["zinc"], reviewer:SCREENER, status:"Pending", ird:"2026-12-01" }],
  cases:[{ id:"k1", number:"C-1", pmid:"111", portfolio:"Acme", status:"Draft", assignee:SCREENER, createdAt:now, provenance:{ patientId:"P1" },
    data:{ patient:{ age:{ value:"54" }, age_group:{ value:"Child" } }, products:[{ name:{ value:"Drug X" }, role:"suspect", action_taken:{ value:"Dose not changed" }, stop_date:{ value:"2026-02-12" } }], events:[{ verbatim:{ value:"jaundice" }, outcome:{ value:"Recovered" } }] } }],
  settings:{},
});
const getJson = async (t, who, path) => { const r = await t.get(who, path); return { status:r.status, body:await r.json().catch(() => ({})) }; };

test("/api/v4: managers run agents and see findings; the surveillance proposal runs only on approval, through the existing route", async () => {
  const t = await makeEnv(seed());
  assert.equal((await getJson(t, SCREENER, "/api/v4/overview")).status, 403, "the agent console is for managers");
  assert.equal((await t.call(SCREENER, "/api/v4/run", { agent:"surveillance" })).status, 403);
  const ov = await getJson(t, MANAGER, "/api/v4/overview");
  assert.equal(ov.status, 200); assert.equal(ov.body.scheduled, false, "scheduled agents are off until a manager turns them on");
  assert.deepEqual(ov.body.agents.map(a => a.id), ["surveillance", "extraction", "quality", "operations", "signals"]);
  assert.ok(ov.body.agents.every(a => a.model === "deterministic, no model calls"));
  const r = await t.call(MANAGER, "/api/v4/run", { agent:"surveillance" });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.job.status, "succeeded");
  const findings = (await getJson(t, MANAGER, "/api/v4/findings")).body.findings;
  assert.ok(findings.some(f => f.kind === "pull_incomplete" && f.subject.id === "run1"));
  assert.ok(findings.some(f => f.kind === "molecule_not_searched" && /iron/.test(f.subject.label)));
  const before = await t.state();
  const proposals = (await getJson(t, MANAGER, "/api/v4/proposals")).body.proposals;
  const repair = proposals.find(p => p.action === "run.repair"); assert.ok(repair); assert.equal(repair.status, "proposed");
  assert.deepEqual((await t.state()).runs, before.runs, "nothing ran before approval");
  assert.equal((await t.call(SCREENER, "/api/v4/proposals/" + repair.id, { decision:"approve" })).status, 403);
  const ok = await withFetch(fakeNcbi([]).handler, () => t.call(MANAGER, "/api/v4/proposals/" + repair.id, { decision:"approve" }));
  assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.equal(ok.body.proposal.decidedBy, MANAGER);
  assert.ok(["executed", "failed"].includes(ok.body.proposal.status)); assert.ok(ok.body.proposal.result);
  const audit = await getJson(t, MANAGER, "/api/v4/events?days=1");
  assert.ok(audit.body.events.some(e => e.type === "proposal.approved" && e.by === MANAGER));
  // Policy: only safe actions can be approved in advance.
  assert.equal((await t.call(MANAGER, "/api/v4/policy", { autoApprove:["review.attention"] })).status, 400);
  assert.equal((await t.call(MANAGER, "/api/v4/policy", { autoApprove:["evidence.retry"] })).status, 200);
  assert.equal((await t.state()).settings.intel.autoApproveBy, MANAGER);
  // Dismissing a finding.
  const f = findings.find(x => x.kind === "molecule_not_searched");
  assert.equal((await t.call(MANAGER, "/api/v4/findings/" + f.id, { status:"dismissed", note:"retired molecule" })).body.finding.status, "dismissed");
});

test("/api/v4: quality and operations agents; case and article views follow access rules", async () => {
  const t = await makeEnv(seed());
  assert.equal((await t.call(MANAGER, "/api/v4/run", { agent:"quality" })).status, 200);
  assert.equal((await t.call(MANAGER, "/api/v4/run", { agent:"operations" })).status, 200);
  const findings = (await getJson(t, MANAGER, "/api/v4/findings")).body.findings;
  assert.ok(findings.some(f => f.kind === "contradiction" && f.subject.id === "k1" && f.code === "age_vs_group"));
  assert.ok(findings.some(f => f.kind === "queue_overdue"));
  assert.ok(findings.some(f => f.kind === "person_over_capacity" && f.subject.id === SCREENER));
  const mine = await getJson(t, SCREENER, "/api/v4/case/k1/contradictions");
  assert.equal(mine.status, 200); assert.ok(mine.body.items.some(i => i.code === "action_vs_stop"));
  assert.equal((await getJson(t, SCREENER2, "/api/v4/case/k1/contradictions")).status, 404, "a case the viewer cannot see is not found");
  const art = await getJson(t, SCREENER, "/api/v4/article/111/intel");
  assert.equal(art.status, 200, JSON.stringify(art.body)); assert.ok(art.body.document.confidence); assert.equal(art.body.document.units, undefined, "units only on request");
  assert.equal((await getJson(t, SCREENER2, "/api/v4/article/111/intel")).status, 404, "an article outside the viewer's work is not found");
  const s = await t.state(); assert.deepEqual(s.cases[0].data, seed().cases[0].data, "no agent changed the case");
});

test("/api/v4/tick: service token only, does nothing while the flag is off or a pull is running", async () => {
  const t = await makeEnv(seed());
  const tick = () => t.call(undefined, "/api/v4/tick", {}, { Authorization:"Bearer " + t.env.RUN_TOKEN, "oai-authenticated-user-email":"" });
  assert.equal((await t.call(MANAGER, "/api/v4/tick")).status, 403, "a person cannot drive the scheduler");
  assert.match((await tick()).body.skipped, /off/);
  const s = await t.state(); s.settings.flags = { intel_agents:true }; s.runs.push({ id:"live", portfolio:"Acme", molecule:"zinc", coverage:"running", time:new Date().toISOString() });
  await t.BUCKET.put("bench.json", JSON.stringify(s));
  assert.match((await tick()).body.skipped, /pull is running/, "agents wait while a pull runs");
  s.runs = s.runs.filter(r => r.id !== "live"); await t.BUCKET.put("bench.json", JSON.stringify(s));
  const r = await tick(); assert.equal(r.status, 200); assert.equal(r.body.ran.length, 2, "at most two agents per tick");
  const again = await tick(); assert.deepEqual(again.body.ran.map(x => x.agent), ["quality", "operations"], "agents that just ran are not due again");
  assert.deepEqual((await tick()).body.ran.map(x => x.agent), ["signals"], "4.0 RC: the signal watch comes last");
  assert.equal((await tick()).body.ran.length, 0);
});

test("flags: the 4.0 agents ship with scheduling off", () => {
  const f = Object.fromEntries(FLAGS.map(x => [x.id, x]));
  assert.equal(f.intel_agents.default, false);
  for (const id of ["intel_surveillance", "intel_extraction", "intel_quality", "intel_operations", "intel_signals"]) assert.ok(f[id], id);
});
