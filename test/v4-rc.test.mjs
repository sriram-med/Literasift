// LiteraSift 4.0 RC: predictive QC (root causes, patterns with a minimum sample, priorities with their reasons, readiness before
// approval), signal and aggregate views (duplicate-adjusted counts, emerging patterns, special situations, safety topics, the literature
// section of a periodic report) and operational planning (pace, due-date forecast, reassignment proposals a manager approves).
// Synthetic data only.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, SCREENER2, makeEnv } from "./helpers.mjs";
import { rootCauseOf, qcRecords, qcPatterns, caseRisk, screeningRisk, submissionReadiness, crossWorkflow } from "../worker/modules/intel/qc.js";
import { rootOf, pairTable, emerging, specialTrends, topicMatches, validateTopic, literatureSection, literatureCsv } from "../worker/modules/intel/signals.js";
import { paceOf, breachForecast, allocationSuggestions, simulate, recommendations } from "../worker/modules/intel/ops-plan.js";
import { OPS_SCRIPT } from "../worker/modules/ops-client.js";
import { ACTIONS } from "../worker/modules/intel/orchestrator.js";

const F = v => ({ value:v });
const DAY = 86400000, iso = n => new Date(Date.now() + n * DAY).toISOString(), d = n => iso(n).slice(0, 10);

test("QC root causes and patterns: fixed mapping, no rate below the minimum sample, trend by halves", () => {
  assert.equal(rootCauseOf("Missed adverse event"), "recognition");
  assert.equal(rootCauseOf("Event coding (MedDRA) error"), "coding");
  assert.equal(rootCauseOf("Other"), "unclassified"); assert.equal(rootCauseOf(""), "unclassified");
  const assignments = [];
  for (let i = 0; i < 12; i++) assignments.push({ id:"a" + i, disposition:{ by:"asha", value:"excluded" }, qc:{ status:i < 6 ? "returned" : "approved", code:i < 6 ? "Missed adverse event" : undefined, decidedAt:iso(-30 + i), decidedBy:"quinn" } });
  for (let i = 0; i < 3; i++) assignments.push({ id:"b" + i, disposition:{ by:"ravi", value:"excluded" }, qc:{ status:"returned", code:"Duplicate missed", decidedAt:iso(-10 + i), decidedBy:"quinn" } });
  const cases = [{ id:"k1", qcLog:[{ at:iso(-2), by:"quinn", decision:"return", code:"Dates wrong or missing", de:"asha" }] }];
  const recs = qcRecords({ assignments, cases }, { from:d(-60) });
  assert.equal(recs.length, 16);
  const p = qcPatterns(recs, { minSample:10 });
  const asha = p.people.find(x => x.person === "asha"), ravi = p.people.find(x => x.person === "ravi");
  assert.equal(asha.checked, 13); assert.equal(asha.returned, 7); assert.equal(asha.rate, 53.8); assert.equal(asha.topCause.cause, "recognition");
  assert.equal(ravi.rate, null, "3 decisions are too few for a rate"); assert.equal(ravi.enough, false); assert.equal(ravi.aboveTeam, false);
  assert.equal(p.causes[0].cause, "recognition"); assert.ok(p.causes.some(c => c.cause === "duplicates" && c.returns === 3));
  assert.match(p.note, /not a performance rating/);
  const cw = crossWorkflow({ assignments, cases:[{ id:"k2", number:"C-2", status:"Closed: not a valid ICSR", closedAt:iso(-1), data:{} }] }, { from:d(-60), to:d(1) });
  assert.equal(cw.screeningVsMedical.length, 1); assert.equal(cw.screeningVsQc, 9);
});

test("QC priority: points with reasons; rejection against the article's own evidence ranks high", () => {
  const r = caseRisk({ checks:[{ severity:"critical", title:"x" }, { severity:"major", title:"y" }], contradictions:[{ severity:"critical" }], serious:true, listedness:"unlisted", special:["Pregnancy exposure"], priorReturns:1, screener:{ aboveTeam:true, rate:40, checked:20 }, documentLevel:"low" });
  assert.equal(r.score, 97); assert.equal(r.level, "high");
  assert.ok(r.factors.some(f => /Serious and unlisted/.test(f.text))); assert.ok(r.factors.some(f => /40% of 20/.test(f.text)));
  assert.deepEqual(caseRisk({}), { score:0, level:"low", factors:[] });
  const s = screeningRisk({ decision:"excluded", suspectedLinks:2, fullText:false });
  assert.equal(s.score, 40); assert.equal(s.level, "medium"); assert.match(s.factors[0].text, /linked a suspect product/);
  assert.equal(screeningRisk({ decision:"potential_icsr", fullText:true }).score, 0);
});

test("readiness before approval: blocking, should and could, advice only", () => {
  const data = { products:[{ name:F("Drug X"), role:"suspect", pair_id:"legacy-1" }], events:[{ verbatim:F("rash"), pt:F("Rash") }] };
  const r = submissionReadiness({ data, checks:[{ severity:"critical", category:"Validity", title:"Missing identifiable reporter", suggested_action:"Obtain it." }], qcFlags:[{ path:"events[0].outcome", reason:"wrong", status:"open" }] });
  assert.equal(r.ready, false); assert.equal(r.counts.blocking, 2);
  assert.ok(r.items.some(i => i.area === "Causality" && /Drug X and rash/.test(i.text)));
  assert.ok(r.items.some(i => i.area === "Listedness"));
  assert.match(r.note, /blocks nothing/);
  const done = { products:[{ name:F("Drug X"), role:"suspect", pair_id:"legacy-1" }], events:[{ verbatim:F("rash"), pt:F("Rash"), listedness:F("Listed"), causality_reviewer:F("Possible") }] };
  assert.equal(submissionReadiness({ data:done }).ready, true);
});

const item = (id, over) => ({ id, number:id, pmid:"p" + id, client:"c1", products:["drug x"], events:["rash"], serious:false, listedness:"listed", special:[], date:d(-10), root:id, skip:false, ...over });

test("drug-event counts: duplicates and follow-ups count once, closed-as-invalid cases are left out", () => {
  const cases = [{ id:"k1" }, { id:"k2", duplicateOf:"k1" }, { id:"k3", followUpOf:"k2" }, { id:"k4" }];
  const root = rootOf(cases);
  assert.deepEqual(cases.map(root), ["k1", "k1", "k1", "k4"]);
  const items = [item("k1"), item("k2", { root:"k1" }), item("k3", { root:"k1", serious:true, listedness:"unlisted" }), item("k4"), item("k5", { skip:true })];
  const t = pairTable(items);
  assert.equal(t.rows.length, 1);
  const row = t.rows[0];
  assert.equal(row.reports, 4); assert.equal(row.patients, 2); assert.equal(row.duplicatesRemoved, 2); assert.equal(row.seriousUnlisted, 1);
  assert.equal(pairTable(items, { seriousUnlistedOnly:true }).rows.length, 1);
  assert.equal(pairTable([item("k1", { date:d(-400) })], { from:d(-30) }).rows.length, 0);
});

test("emerging patterns: new pairs, more often than the year before, first serious unlisted; special situation trends", () => {
  const today = d(0), items = [];
  for (let i = 0; i < 4; i++) items.push(item("old" + i, { events:["headache"], date:d(-200 - i * 30) }));
  for (let i = 0; i < 6; i++) items.push(item("new" + i, { events:["headache"], date:d(-5 - i) }));
  items.push(item("n1", { events:["alopecia"], date:d(-3) }), item("n2", { events:["alopecia"], date:d(-4) }));
  items.push(item("su", { events:["seizure"], date:d(-2), serious:true, listedness:"unlisted" }));
  const e = emerging(items, { today });
  const by = ev => e.patterns.find(p => p.event === ev);
  assert.ok(by("headache").reasons.some(r => r.code === "more_often"), "6 against about 1 expected");
  assert.ok(by("alopecia").reasons.some(r => r.code === "new_pair"));
  assert.ok(by("seizure").reasons.some(r => r.code === "first_serious_unlisted")); assert.equal(e.patterns[0].event, "seizure", "serious unlisted first");
  assert.match(e.note, /not proof of a signal/);
  const st = specialTrends([item("s1", { special:["Pregnancy exposure"], date:d(-3) }), item("s2", { special:["Pregnancy exposure"], date:d(-200) })], { today });
  assert.equal(st.rows[0].total, 2); assert.equal(st.rows[0].last3, 1); assert.equal(st.rows[0].counts.length, 13);
});

test("safety topics: whole phrases and listed synonyms only, by client and product", () => {
  const v = validateTopic({ label:"Liver", client:"c1", terms:"liver injury, Jaundice" }, [{ id:"c1" }]);
  assert.equal(v.ok, true); assert.deepEqual(v.topic.terms, ["liver injury", "jaundice"]);
  assert.equal(validateTopic({ label:"x", client:"nope", terms:"" }, [{ id:"c1" }]).ok, false);
  const docs = [
    { pmid:"1", client:"c1", products:["drug x"], date:d(-1), kind:"abstract", text:"Hepatotoxicity after drug X." },
    { pmid:"2", client:"c1", products:["drug x"], date:d(-1), kind:"abstract", text:"The liver was normal; no injury was seen." },
    { pmid:"3", client:"c2", products:["drug x"], date:d(-1), kind:"abstract", text:"Jaundice after drug X." },
    { pmid:"4", client:"c1", products:["drug y"], date:d(-1), kind:"abstract", text:"Jaundice after drug Y." },
  ];
  const hits = topicMatches({ ...v.topic, product:"drug x" }, docs);
  assert.deepEqual(hits.map(h => h.pmid), ["1"], "a synonym matches; loose words, other clients and other products do not");
  assert.deepEqual(topicMatches(v.topic, docs).map(h => h.pmid).sort(), ["1", "4"]);
});

test("literature section of a periodic report: counts, references, new pairs, CSV", () => {
  const items = [item("k1", { pmid:"11", date:d(-10), serious:true, listedness:"unlisted" }), item("k0", { pmid:"10", date:d(-400) }), item("k2", { pmid:"12", events:["nausea"], date:d(-5) })];
  const arts = [{ pmid:"11", title:"T1", citation:"A. T1.", decision:"potential_icsr", products:["drug x"] }, { pmid:"13", title:"T3", decision:"excluded", products:["drug x"] }, { pmid:"12", title:"T2", decision:"potential_icsr", products:["drug x"] }];
  const s = literatureSection(items, arts, { client:"c1", product:"drug x", from:d(-30), to:d(0) });
  assert.equal(s.counts.articlesScreened, 3); assert.equal(s.counts.potentialIcsr, 2); assert.equal(s.counts.excluded, 1); assert.equal(s.counts.patients, 2); assert.equal(s.counts.seriousUnlisted, 1);
  assert.deepEqual(s.newPairs.map(p => p.event), ["nausea"], "rash was reported before the period");
  assert.deepEqual(s.references.map(r => r.pmid), ["11", "12"]); assert.deepEqual(s.references[0].cases, ["k1"]);
  const csv = literatureCsv(s);
  assert.match(csv, /^Section,/); assert.match(csv, /Reference,11,A\. T1\.,potential_icsr,k1/); assert.match(csv, /not proof of a signal/);
});

test("planning: pace, due dates at that pace, suggestions within capacity and coverage, what-if", () => {
  const today = d(0), assignments = [];
  for (let i = 0; i < 14; i++) assignments.push({ disposition:{ by:"asha", at:iso(-i) } });
  const pace = paceOf(assignments, { today });
  assert.equal(pace.rates.get("asha"), 1); assert.equal(pace.median, 1);
  const items = [1, 2, 3].map(i => ({ id:"i" + i, pmid:"" + i, portfolio:"A", client:"c1", state:"screening", owner:"asha", dueAt:d(1) })).concat([{ id:"u1", pmid:"9", portfolio:"A", client:"c1", state:"unallocated", owner:"", dueAt:d(5) }]);
  const late = breachForecast(items, { today, pace });
  assert.deepEqual(late.items.map(x => x.id), ["i3"], "one a day: the first two are done by tomorrow, the third is not");
  assert.equal(late.items[0].projected, d(2));
  const people = [{ email:"asha", name:"Asha", capacity:10, open:3 }, { email:"ravi", name:"Ravi", capacity:2, open:1 }, { email:"away", name:"Away", capacity:50, open:0, away:true }, { email:"other", name:"Other", capacity:50, open:0 }];
  const sug = allocationSuggestions(items, people, { today, pace, late:late.items, canScreen:(e, pf) => e !== "other" && pf === "A" });
  assert.deepEqual(sug.map(s => [s.id, s.to]), [["i3", "ravi"], ["u1", "asha"]], "the late item goes to ravi's one free place, not back to asha; the unheld item then goes to asha; the person away and the one without the client get nothing");
  assert.match(sug[0].reason, /covers this client and has room/); assert.ok(!/\d+ of \d+/.test(sug[0].reason), "the reason stays the same from run to run");
  const sim = simulate(items, people, { pace, add:1 });
  assert.equal(sim.open, 4); assert.equal(sim.perDay, 2); assert.equal(sim.daysToClear, 2);
  assert.equal(recommendations({ late:late.items, suggestions:sug }).length, 2);
  assert.equal(ACTIONS["assign.reassign"].safe, false, "a reassignment always waits for a manager");
});

const base = () => ({
  profiles:[{ email:MANAGER, name:"Boss", role:"manager", active:true }, { email:SCREENER, name:"Asha", role:"reviewer", active:true, capacity:99 }, { email:SCREENER2, name:"Ravi", role:"reviewer", active:true, capacity:99 }],
  clients:[{ id:"c1", name:"Acme" }], watches:[{ id:"w1", portfolio:"Acme", molecule:"drug x", client:"c1", query:"drug x" }],
  articles:{ 1:{ id:"1", title:"Hepatotoxicity with drug X", abstract:"A woman developed jaundice.", authors:["Lee A"], journal:"J Test" }, 2:{ id:"2", title:"Rash with drug X", abstract:"Synthetic." } },
  assignments:[
    { id:"a1", pmid:"1", portfolio:"Acme", molecules:["drug x"], reviewer:SCREENER, status:"QC pending", ird:d(-3), createdAt:iso(-3), disposition:{ value:"excluded", by:SCREENER, at:iso(-2) }, qc:{ status:"pending", reviewer:MANAGER } },
    { id:"a2", pmid:"2", portfolio:"Acme", molecules:["drug x"], reviewer:SCREENER, status:"Pending", ird:d(-1), createdAt:iso(-1), dueAt:d(1) },
  ],
  cases:[{ id:"k1", number:"C-1", pmid:"1", portfolio:"Acme", molecule:"drug x", status:"Draft", stage:"qc", assignee:SCREENER, screener:SCREENER, createdAt:iso(-2),
    data:{ products:[{ name:F("Drug X"), role:"suspect" }], events:[{ verbatim:F("jaundice"), pt:F("Jaundice"), seriousness:{ hospitalization:true }, listedness:F("Unlisted") }], special_situations:["Pregnancy exposure"] } }],
});

test("routes: readiness follows case access and hides the screener factor from non-managers; QC views are for managers", async () => {
  const t = await makeEnv(base());
  const get = async (who, path) => { const r = await t.get(who, path); return { status:r.status, body:await r.json().catch(() => null) }; };
  const r = await get(SCREENER, "/api/v4/case/k1/readiness");
  assert.equal(r.status, 200); assert.equal(r.body.readiness.ready, false);
  assert.ok(r.body.qcPriority.factors.some(f => /Serious and unlisted/.test(f.text)));
  assert.ok(!r.body.qcPriority.factors.some(f => /return rate/.test(f.text)));
  assert.equal((await get(SCREENER2, "/api/v4/case/k1/readiness")).status, 404);
  assert.equal((await get(SCREENER, "/api/v4/qc/priorities")).status, 403);
  const pr = await get(MANAGER, "/api/v4/qc/priorities");
  assert.equal(pr.status, 200); assert.deepEqual(pr.body.items.map(x => x.kind).sort(), ["case", "screening"]);
  assert.ok(pr.body.items.find(x => x.kind === "screening").factors.some(f => /abstract only/.test(f.text)));
  const pat = await get(MANAGER, "/api/v4/qc/patterns?weeks=4");
  assert.equal(pat.status, 200); assert.ok(pat.body.rootCauses.recognition);
});

test("routes: signals over visible cases, safety topics, literature section and the operations plan", async () => {
  const t = await makeEnv(base());
  const get = async (who, path) => { const r = await t.get(who, path); return { status:r.status, body:r.headers.get("content-type")?.includes("json") ? await r.json() : await r.text() }; };
  const s = await get(SCREENER, "/api/v4/signals");
  assert.equal(s.status, 200); assert.equal(s.body.cases, 1); assert.equal(s.body.pairs.rows[0].event, "jaundice"); assert.equal(s.body.pairs.rows[0].seriousUnlisted, 1);
  assert.equal((await get(SCREENER2, "/api/v4/signals")).body.cases, 0, "a case the viewer cannot open is not counted for them");
  assert.equal((await t.call(SCREENER, "/api/v4/topics", { label:"Liver", client:"c1", terms:["liver injury"] })).status, 403);
  assert.equal((await t.call(MANAGER, "/api/v4/topics", { label:"x", client:"c1", terms:[] })).status, 400);
  const made = await t.call(MANAGER, "/api/v4/topics", { label:"Liver", client:"c1", terms:["liver injury", "jaundice"] });
  assert.equal(made.status, 200);
  const id = made.body.topic.id, m = await get(MANAGER, "/api/v4/topics/" + id + "/matches");
  assert.deepEqual(m.body.matches.map(x => x.pmid), ["1"]);
  assert.equal((await get(MANAGER, "/api/v4/aggregate/literature?client=c1&from=" + d(-30))).status, 400);
  const lit = await get(MANAGER, "/api/v4/aggregate/literature?client=c1&from=" + d(-30) + "&to=" + d(0));
  assert.equal(lit.status, 200); assert.equal(lit.body.counts.articlesScreened, 1); assert.equal(lit.body.counts.patients, 1);
  const csv = await get(MANAGER, "/api/v4/aggregate/literature?client=c1&from=" + d(-30) + "&to=" + d(0) + "&format=csv");
  assert.match(csv.body, /Drug-event pair,drug x,jaundice,1,1/);
  const plan = await get(MANAGER, "/api/v4/ops/plan?add=1");
  assert.equal(plan.status, 200); assert.ok(Array.isArray(plan.body.suggestions)); assert.ok(plan.body.simulation.whatIf);
  const audit = await t.BUCKET.get("audit.json") || null; void audit;
});

test("agents: the signal watch raises a pattern; a reassignment proposal moves the item only after a manager approves it", async () => {
  const st = base();
  // Nobody holds a2, so the operations watch suggests a screener with room.
  st.assignments[1].reviewer = "";
  const t = await makeEnv(st);
  const sig = await t.call(MANAGER, "/api/v4/run", { agent:"signals" });
  assert.equal(sig.status, 200);
  const f = await (await t.get(MANAGER, "/api/v4/findings?agent=signals")).json();
  assert.ok(f.findings.some(x => x.kind === "emerging_pattern" && /First serious unlisted/.test(x.title)));
  const ops = await t.call(MANAGER, "/api/v4/run", { agent:"operations" });
  assert.equal(ops.status, 200);
  const props = (await (await t.get(MANAGER, "/api/v4/proposals")).json()).proposals.filter(p => p.action === "assign.reassign");
  assert.equal(props.length, 1); assert.deepEqual(props[0].params.ids, ["a2"]);
  assert.equal((await t.state()).assignments.find(a => a.id === "a2").reviewer, "", "nothing moved yet");
  const ok = await t.call(MANAGER, "/api/v4/proposals/" + props[0].id, { decision:"approve" });
  assert.equal(ok.status, 200); assert.equal(ok.body.proposal.status, "executed");
  const a2 = (await t.state()).assignments.find(a => a.id === "a2");
  assert.equal(a2.reviewer, props[0].params.to); assert.match(a2.history.at(-1).note, /Reassigned from nobody/);
});

test("operations view: the RC views sit inside the agent findings tab", () => {
  assert.match(OPS_SCRIPT, /data-ls3rc="/);
  for (const p of ["/api/v4/qc/priorities", "/api/v4/qc/patterns", "/api/v4/ops/plan", "/api/v4/signals"]) assert.ok(OPS_SCRIPT.includes(p), p);
});
