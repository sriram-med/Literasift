// Enterprise release E4: clinical context (route of administration, temporal relationship, product combinations) and the Insights dashboard.
// The extraction is deterministic and cites the passage it read; timing is presented as support for or against a relationship, never as causality. Synthetic data only.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, SCREENER2, makeEnv } from "./helpers.mjs";
import { latencyFromText, routesIn, parseDate, parseDuration, ttoBucket, temporalPair, combinationParts, caseCombination, caseClinical, articleClinical } from "../worker/modules/clinical-context.js";
import { filterItems, insightsOf } from "../worker/modules/insights.js";

const f = value => ({ value, state:"edited", evidence:[{ excerpt:"synthetic passage: " + value }] });
const codes = text => routesIn(text).map(r => r.code);

test("routes of administration map to ICH E2B codes, most specific first, without body-site false positives", () => {
  assert.deepEqual(codes("The drug was given intravenously over 30 minutes."), ["042"]);
  assert.deepEqual(codes("She received an IV bolus of 2 g."), ["040"]);
  assert.deepEqual(codes("He developed oral ulcers and oral mucositis."), []);
  assert.deepEqual(codes("vaginal tablets were used"), ["067"]);
  assert.deepEqual(codes("200 mg tablets twice daily"), ["048"]);
  assert.deepEqual(codes("eye drops four times a day"), ["047"]);
  assert.deepEqual(codes("intravitreal injection"), ["031"]);
  assert.deepEqual(codes("40 mg SC every other week"), ["058"]);
  assert.deepEqual(codes("IMPORTANT information"), []);
  assert.deepEqual(codes("nebulised salbutamol"), ["055"]);
  assert.deepEqual(codes("intrathecal methotrexate and oral prednisolone"), ["037", "048"]);
});

test("dates and durations are parsed with their precision", () => {
  assert.equal(parseDate("2026-03-10").precision, "day");
  assert.equal(parseDate("2026-03").precision, "month");
  assert.equal(parseDate("2026").precision, "year");
  assert.equal(parseDate(""), null);
  assert.equal(parseDuration("3 days").days, 3);
  assert.equal(parseDuration("two weeks").days, 14);
  assert.equal(parseDuration("6 hours").days, 0.25);
  assert.equal(parseDuration("several days"), null);
  assert.equal(ttoBucket(0.25), "lt1"); assert.equal(ttoBucket(7), "1to7"); assert.equal(ttoBucket(30), "8to30"); assert.equal(ttoBucket(400), "gt365"); assert.equal(ttoBucket(null), "unknown"); assert.equal(ttoBucket(-2), "unknown");
});

test("temporal relationship: before, during, after start, after stop, uncertain and unknown, each with its support text", () => {
  const ev = (o = {}) => ({ verbatim:f("rash"), ...o });
  const before = temporalPair({ name:f("drug A"), start_date:f("2026-03-10") }, ev({ onset_date:f("2026-03-01") }));
  assert.equal(before.category, "before"); assert.equal(before.latencyDays, -9); assert.match(before.support, /^Against/);
  const during = temporalPair({ name:f("drug A"), start_date:f("2026-03-01"), stop_date:f("2026-03-20"), dechallenge:f("Positive"), rechallenge:f("Positive") }, ev({ onset_date:f("2026-03-08") }));
  assert.equal(during.category, "during"); assert.equal(during.latencyDays, 7); assert.equal(during.bucket, "1to7"); assert.match(during.support, /^Strong/);
  assert.ok(during.evidence.length >= 2, "the passages the dates came from are returned");
  const after = temporalPair({ name:f("drug A"), start_date:f("2026-03-01") }, ev({ onset_date:f("2026-03-31") }));
  assert.equal(after.category, "after_start"); assert.match(after.support, /^Compatible/);
  const stop = temporalPair({ name:f("drug A"), start_date:f("2026-03-01"), stop_date:f("2026-03-05") }, ev({ onset_date:f("2026-03-25") }));
  assert.equal(stop.category, "after_stop"); assert.equal(stop.gapAfterStopDays, 20);
  const coarse = temporalPair({ name:f("drug A"), start_date:f("2026-03") }, ev({ onset_date:f("2026-03-15") }));
  assert.equal(coarse.category, "uncertain"); assert.match(coarse.support, /Cannot be judged/);
  const tto = temporalPair({ name:f("drug A") }, ev({ time_to_onset:f("2 weeks") }));
  assert.equal(tto.latencyDays, 14); assert.equal(tto.category, "after_start");
  const none = temporalPair({ name:f("drug A") }, ev());
  assert.equal(none.category, "unknown"); assert.deepEqual(none.missing, ["therapy start", "event onset or time to onset"]);
});

test("combinations: fixed-dose products split into components; interacting, co-suspect and co-medication cases are told apart", () => {
  assert.deepEqual(combinationParts("amoxicillin/clavulanic acid"), ["amoxicillin", "clavulanic acid"]);
  assert.deepEqual(combinationParts("sacubitril + valsartan"), ["sacubitril", "valsartan"]);
  assert.deepEqual(combinationParts("warfarin"), []);
  const p = (name, role) => ({ name:f(name), role });
  assert.equal(caseCombination([p("warfarin", "suspect"), p("fluconazole", "interacting")]).kind, "Interaction reported");
  assert.equal(caseCombination([p("drug A", "suspect"), p("drug B", "suspect")]).kind, "Co-suspect drugs");
  assert.equal(caseCombination([p("amoxicillin/clavulanic acid", "suspect")]).kind, "Fixed-dose combination");
  assert.equal(caseCombination([p("drug A", "suspect"), p("drug C", "concomitant")]).kind, "With co-medication");
  assert.equal(caseCombination([p("drug A", "suspect")]).kind, "Single drug");
  assert.equal(caseCombination([]).kind, "No drug recorded");
  // Two concomitants are not a pair of interest; suspect with each concomitant is.
  const c = caseCombination([p("drug A", "suspect"), p("drug C", "concomitant"), p("drug D", "concomitant")]);
  assert.equal(c.pairs.length, 2);
});

test("case clinical context reads routes and timing per suspect drug and event", () => {
  const cl = caseClinical({ products:[{ name:f("drug A"), role:"suspect", route:f("Intravenous"), start_date:f("2026-03-01") }, { name:f("drug C"), role:"concomitant", route:f("oral") }],
    events:[{ verbatim:f("rash"), onset_date:f("2026-03-04") }] });
  assert.equal(cl.temporal.length, 1, "concomitant drugs are not paired with events");
  assert.equal(cl.temporal[0].latencyDays, 3);
  assert.deepEqual(cl.routes.map(r => r.routes.map(x => x.code)), [["042"], ["048"]]);
  assert.equal(cl.summary.combination, "With co-medication"); assert.equal(cl.summary.latencyDays, 3);
});

test("article clinical context: routes only from sentences that name the molecule, timing from the case facts", () => {
  const article = { title:"Hepatitis after drug A", abstract:"A 50-year-old woman received drug A intravenously for 5 days. Her husband takes oral vitamins. Liver enzymes rose." };
  const cl = articleClinical(article, ["drug A"], { latency:{ value:"5 days", evidence:"received drug A intravenously for 5 days" }, concomitants:[{ name:"omeprazole" }] });
  assert.deepEqual(cl.routes.map(r => r.code), ["042"], "the oral route in a sentence without the molecule is ignored");
  assert.match(cl.routes[0].evidence, /intravenously/);
  assert.equal(cl.temporal.latencyDays, 5); assert.equal(cl.temporal.category, "after_start");
  assert.equal(cl.combination.kind, "With co-medication"); assert.equal(cl.source, "article");
});

test("time to onset is read from article text only next to an onset verb and only when measured from the drug", () => {
  const d = s => latencyFromText([s])?.days ?? null;
  assert.equal(d("After 2 days the patient developed hepatitis."), 2);
  assert.equal(d("Within 6 hours she developed anaphylaxis."), 0.25);
  assert.equal(d("A rash appeared 3 weeks after starting the drug."), 21);
  assert.equal(d("After 5 days of hospitalisation he developed fever."), null);
  assert.equal(d("Two weeks after discontinuation, symptoms occurred."), null);
  assert.equal(d("He was followed for 3 years."), null);
  assert.equal(d("Onset was noted after several days."), null);
  const cl = articleClinical({ title:"x", abstract:"A man received drug A orally. After 10 days the patient developed rash." }, ["drug A"], {});
  assert.equal(cl.temporal.latencyDays, 10); assert.deepEqual(cl.temporal.evidence, ["After 10 days the patient developed rash."]);
});

test("insights: filters narrow the rows and every chart sums to the matched count", () => {
  const item = (id, o) => ({ kind:"article", id, title:"T" + id, clientId:"c1", clientName:"Acme", molecule:"drug A", status:"Pending", overdue:false, routes:[], drugs:["drug A"], events:["rash"], pairs:[], interactingPairs:[],
    temporal:{ category:"unknown", latencyDays:null, bucket:"unknown" }, combination:{ kind:"Single drug" }, ...o });
  const items = [
    item("1", { routes:[{ code:"042", term:"Intravenous" }], temporal:{ category:"after_start", latencyDays:3, bucket:"1to7" } }),
    item("2", { routes:[{ code:"048", term:"Oral" }], temporal:{ category:"before", latencyDays:-2, bucket:"unknown" }, combination:{ kind:"With co-medication" }, pairs:[["drug A", "drug C"]], overdue:true }),
    item("3", { clientId:"c2", clientName:"Beta", status:"Complete" })
  ];
  const all = insightsOf(items, {});
  assert.equal(all.matched, 3); assert.equal(all.kpis.overdue, 1); assert.equal(all.kpis.beforeExposure, 1); assert.equal(all.kpis.routeStated, 2);
  const sum = list => list.reduce((s, x) => s + x.n, 0);
  assert.equal(sum(all.charts.temporal), 3); assert.equal(sum(all.charts.tto), 3); assert.equal(sum(all.charts.statuses), 3); assert.equal(sum(all.charts.clients), 3); assert.equal(sum(all.charts.combos), 3);
  assert.deepEqual(filterItems(items, { route:"042" }).map(x => x.id), ["1"]);
  assert.deepEqual(filterItems(items, { route:"none" }).map(x => x.id), ["3"]);
  assert.deepEqual(filterItems(items, { temporal:"before" }).map(x => x.id), ["2"]);
  assert.deepEqual(filterItems(items, { tto:"1to7" }).map(x => x.id), ["1"]);
  assert.deepEqual(filterItems(items, { combination:"With co-medication" }).map(x => x.id), ["2"]);
  assert.deepEqual(filterItems(items, { client:"c2" }).map(x => x.id), ["3"]);
  assert.deepEqual(filterItems(items, { overdue:true }).map(x => x.id), ["2"]);
  const one = insightsOf(items, { route:"048" });
  assert.equal(one.matched, 1); assert.equal(one.total, 3); assert.equal(sum(one.charts.temporal), 1);
});

const art = (id, abstract) => ({ id, title:"Synthetic case " + id, abstract, caseFacts:{ latency:{ value:"10 days", evidence:"after 10 days" }, concomitants:[] } });
const asg = (id, pmid, reviewer, extra = {}) => ({ id, pmid, portfolio:"Acme", molecules:["drug A"], reviewer, status:"Pending", ...extra });
const kase = (id, assignee, route) => ({ id, number:"LS-2026-" + id, pmid:"1", portfolio:"Acme", molecule:"drug A", status:"Draft", assignee, createdAt:"2026-11-01T08:00:00Z",
  data:{ products:[{ role:"suspect", name:f("amoxicillin/clavulanic acid"), route:f(route), start_date:f("2026-11-01") }, { role:"concomitant", name:f("warfarin") }], events:[{ verbatim:f("rash"), onset_date:f("2026-11-04") }] } });

test("/api/insights covers articles and cases, and a screener sees only their own work", async () => {
  const t = await makeEnv({
    profiles:[{ email:MANAGER, name:"Boss", role:"manager", active:true }, { email:SCREENER, name:"Asha", role:"reviewer", active:true }, { email:SCREENER2, name:"Ravi", role:"reviewer", active:true }],
    articles:{ "1":art("1", "Drug A was given intravenously."), "2":art("2", "Drug A tablets were taken orally.") },
    assignments:[asg("a1", "1", SCREENER), asg("a2", "2", SCREENER2, { dueAt:"2020-01-01" })],
    cases:[kase("c1", SCREENER, "oral"), kase("c2", SCREENER2, "IV")]
  });
  const m = (await t.call(MANAGER, "/api/insights", { source:"articles" })).body;
  assert.equal(m.matched, 2); assert.equal(m.kpis.overdue, 1); assert.equal(m.kpis.withTiming, 2);
  assert.deepEqual(m.charts.routes.map(r => r.label).sort(), ["Intravenous (not otherwise specified)", "Oral"]);
  const f1 = (await t.call(MANAGER, "/api/insights", { source:"articles", route:"042" })).body;
  assert.equal(f1.matched, 1); assert.equal(f1.rows[0].pmid, "1");
  const s = (await t.call(SCREENER, "/api/insights", { source:"articles" })).body;
  assert.equal(s.matched, 1, "only the screener's own assignment"); assert.equal(s.rows[0].pmid, "1");
  const mc = (await t.call(MANAGER, "/api/insights", { source:"cases" })).body;
  assert.equal(mc.matched, 2); assert.equal(mc.kpis.medianLatencyDays, 3); assert.equal(mc.kpis.multiDrug, 2);
  const sc = (await t.call(SCREENER, "/api/insights", { source:"cases" })).body;
  assert.equal(sc.matched, 1); assert.equal(sc.rows[0].id, "c1");
});

test("/api/case-clinical: timeline, routes, fixed-dose components for the label check, visibility and the feature flag", async () => {
  const t = await makeEnv({ profiles:[{ email:MANAGER, name:"Boss", role:"manager", active:true }, { email:SCREENER, name:"Asha", role:"reviewer", active:true }, { email:SCREENER2, name:"Ravi", role:"reviewer", active:true }],
    cases:[kase("c1", SCREENER, "oral")] });
  const r = await t.call(SCREENER, "/api/case-clinical", { id:"c1" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.temporal[0].latencyDays, 3); assert.equal(r.body.temporal[0].category, "after_start");
  assert.deepEqual(r.body.checkNames, ["amoxicillin", "clavulanic acid", "warfarin"]);
  assert.equal(r.body.combination.kind, "Fixed-dose combination");
  assert.match(r.body.note, /not a causality assessment/);
  assert.equal((await t.call(SCREENER2, "/api/case-clinical", { id:"c1" })).status, 404, "another screener's case is not visible");
  assert.equal((await t.call(MANAGER, "/api/case-clinical", { id:"nope" })).status, 404);
  const off = await makeEnv({ cases:[kase("c1", SCREENER, "oral")], settings:{ qcPotentialIcsr:true, pullWeek:"off", flags:{ clinical_insights:false } } });
  assert.equal((await off.call(MANAGER, "/api/case-clinical", { id:"c1" })).status, 403);
  assert.equal((await off.call(MANAGER, "/api/insights", {})).status, 403);
});

test("articles detected before E4 get their clinical context filled in by housekeeping", async () => {
  const t = await makeEnv({ articles:{ "1":art("1", "Drug A was given intravenously.") }, assignments:[asg("a1", "1", SCREENER)] });
  await t.call(MANAGER, "/api/evidence", {});
  const a = (await t.state()).articles["1"];
  assert.equal(a.clinicalV, 2); assert.ok(a.clinical, "clinical context stored");
  assert.ok(a.clinical.routes.some(r => r.code === "042"));
});
