// LiteraSift 3.0 Alpha: canonical models and contract, the central review lifecycle (states, legal moves, inconsistencies, durable events),
// the read-only paginated /api/v3 data access layer, conflict detection on review saves, and the removal of the PV Nexus link. Synthetic data only.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, SCREENER2, makeEnv, withFetch } from "./helpers.mjs";
import { z, Review, CONTRACT, recordRev } from "../worker/modules/models.js";
import { reviewState, caseState, isLegal, nextStates, reviewIssues, lifecycleSnapshot, diffLifecycle, readLifecycle, flushLifecycle, lifecycleReport } from "../worker/modules/lifecycle.js";

const item = (id, extra = {}) => ({ id:"r" + id, pmid:String(40000000 + id), portfolio:"Acme", molecules:["zinc"], reviewer:SCREENER, status:"Pending", ...extra });
const article = id => ({ title:"Synthetic case " + id, abstract:"A synthetic abstract.", journal:"Test J", date:"2026-11-01", pubTypes:["Case Reports"] });
const seed = (n = 3) => ({ clients:[{ id:"c1", name:"Acme" }], articles:Object.fromEntries(Array.from({ length:n }, (_, i) => [String(40000001 + i), article(i + 1)])), assignments:Array.from({ length:n }, (_, i) => item(i + 1)) });

test("models: the schema builder validates, reports paths, and the contract lists every model", () => {
  const S = z.object({ a:z.string({ max:3 }), b:z.number({ int:true }).optional(), c:z.array(z.enum(["x", "y"])) });
  assert.deepEqual(S.parse({ a:"ok", c:["x"] }), { a:"ok", b:null, c:["x"] });
  const bad = S.safeParse({ a:"long", b:1.5, c:["z"] });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.errors.map(e => e.path).sort(), ["a", "b", "c[0]"]);
  assert.throws(() => S.parse(null), /Invalid/);
  for (const m of ["Article", "Review", "Case", "Molecule", "Client", "Evidence", "LifecycleEvent", "Decision"]) assert.ok(CONTRACT.models[m], m);
  assert.ok(CONTRACT.version.startsWith("3.0.0"));
});

test("models: a record's revision is stable for the same content and changes with any change", () => {
  const a = item(1), b = { ...item(1) };
  assert.equal(recordRev(a), recordRev(b));
  assert.equal(recordRev({ x:1, y:2 }), recordRev({ y:2, x:1 }), "key order does not matter");
  assert.notEqual(recordRev(a), recordRev({ ...a, status:"Complete" }));
  assert.match(recordRev(a), /^[0-9a-f]{16}$/);
});

test("lifecycle: every legacy field combination maps to one canonical state", () => {
  assert.equal(reviewState({ status:"Pending" }), "unallocated");
  assert.equal(reviewState(item(1)), "screening");
  assert.equal(reviewState(item(1, { status:"In review" })), "screening");
  assert.equal(reviewState(item(1, { status:"Full text needed" })), "full_text_needed");
  assert.equal(reviewState(item(1, { status:"Awaiting QC", disposition:{ value:"excluded" }, qc:{ status:"pending", reviewer:"q@x" } })), "qc_pending");
  assert.equal(reviewState(item(1, { status:"QC returned", disposition:{ value:"excluded" }, qc:{ status:"returned", reviewer:"q@x" } })), "qc_returned");
  assert.equal(reviewState(item(1, { status:"Complete", disposition:{ value:"excluded" }, qc:{ status:"approved" } })), "closed");
  assert.equal(reviewState(item(1, { status:"Complete", disposition:{ value:"potential_icsr" }, stage:"medical_review", medicalReviewer:"m@x" })), "medical_review");
  assert.equal(reviewState(item(1, { stage:"closed", status:"Complete" })), "closed");
  assert.equal(reviewState(item(1, { disposition:{ value:"potential_icsr" } })), "medical_review", "a potential ICSR with no QC record waits for medical review");
  assert.equal(caseState({ status:"Draft" }), "draft");
  assert.equal(caseState({ stage:"qc", status:"Draft" }), "qc");
  assert.equal(caseState({ status:"Ready for medical review" }), "medical_review");
  assert.equal(caseState({ approval:{ by:"m@x" } }), "approved");
  assert.equal(caseState({ status:"Closed: not a valid ICSR" }), "closed");
});

test("lifecycle: legal moves, role-aware next states and reopening", () => {
  assert.equal(isLegal("review", "screening", "qc_pending"), true);
  assert.equal(isLegal("review", "qc_pending", "qc_returned"), true);
  assert.equal(isLegal("review", "unallocated", "qc_returned"), false);
  assert.equal(isLegal("review", "closed", "screening"), true);
  assert.deepEqual(nextStates("review", "closed", "screener", true), [], "a screener cannot reopen a closed item");
  assert.ok(nextStates("review", "closed", "manager").includes("screening"));
  assert.ok(nextStates("review", "qc_pending", "screener", true).includes("qc_returned"), "the QC reviewer who holds the item can return it");
});

test("lifecycle: inconsistent field combinations are named and counted, nothing is changed", () => {
  const bad = item(1, { status:"Awaiting QC", qc:{ status:"returned" } }), copy = JSON.stringify(bad);
  assert.deepEqual(reviewIssues(bad), ["status_awaiting_qc_without_pending_qc"]);
  assert.deepEqual(reviewIssues(item(2, { status:"Complete", qc:{ status:"pending", reviewer:"q@x" } })), ["complete_with_qc_pending", "complete_without_decision"]);
  assert.deepEqual(reviewIssues(item(3)), []);
  assert.equal(JSON.stringify(bad), copy);
  const r = lifecycleReport({ assignments:[bad, item(3), item(4, { archived:true })] });
  assert.equal(r.issueTotal, 1); assert.equal(r.reviews.screening, 1); assert.equal(r.reviews.qc_pending, 1); assert.equal(r.examples[0].rule, "status_awaiting_qc_without_pending_qc");
});

test("lifecycle: one write's changes become created, transition, reopen, unexpected and removed events", () => {
  const before = { assignments:[item(1), item(2, { stage:"closed" }), item(3, { status:"Pending", reviewer:"" }), item(4)], cases:[] };
  const after = { assignments:[
    { ...item(1, { status:"Full text needed" }), history:[{ by:SCREENER, at:"2026-12-12T10:00:00Z" }] },
    item(2, { stage:"screening" }),
    item(3, { status:"QC returned", reviewer:"", qc:{ status:"returned" } }),
    item(5),
  ], cases:[{ id:"k1", number:"LS-1", status:"Draft" }] };
  let n = 0; const events = diffLifecycle(lifecycleSnapshot(before), after, { at:"2026-12-12T10:00:00.000Z", uuid:() => "e" + (++n) });
  const by = id => events.find(e => e.entityId === (id === "k1" ? id : "r" + id));
  assert.equal(by(String(1)).kind, "transition"); assert.equal(by(String(1)).to, "full_text_needed"); assert.equal(by(String(1)).actor, SCREENER);
  assert.equal(by(String(2)).kind, "reopen");
  assert.equal(by(String(3)).kind, "unexpected"); assert.equal(by(String(3)).legal, false);
  assert.equal(by(String(4)).kind, "removed");
  assert.equal(by(String(5)).kind, "created");
  assert.equal(by("k1").entity, "case"); assert.equal(by("k1").kind, "created");
  assert.equal(events.length, 6);
});

test("lifecycle: events from any write path are stored in the daily log, outside the state document", async () => {
  const t = await makeEnv({ ...seed(2), settings:{ qcRate:0 } }); t.env.LIFECYCLE_SYNC = "1";
  const [{ id }, second] = (await t.state()).assignments;
  const r = await t.call(SCREENER, "/api/disposition", { id, value:"full_text_needed", note:"PDF needed" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await t.call(MANAGER, "/api/disposition", { id:second.id, value:"aggregate_safety" })).status, 200);
  await flushLifecycle(t.BUCKET);
  const events = await readLifecycle(t.BUCKET, { days:1 });
  const mine = events.find(e => e.entityId === id);
  assert.ok(mine, JSON.stringify(events));
  assert.equal(mine.from, "screening"); assert.equal(mine.to, "full_text_needed"); assert.equal(mine.actor, SCREENER); assert.equal(mine.legal, true);
  assert.ok(events.some(e => e.pmid === "40000002" && e.to === "closed"));
  const state = await t.state();
  assert.equal(state.lifecycle, undefined, "events never enter the state document");
  // Switched off: no new events.
  await t.call(MANAGER, "/api/feature-flags", { id:"lifecycle_events", on:false });
  await t.call(SCREENER, "/api/review", { id, status:"Pending", note:"" });
  await flushLifecycle(t.BUCKET);
  assert.equal((await readLifecycle(t.BUCKET, { days:1 })).filter(e => e.entityId === id).length, 1);
});

test("v3 API: contract, paged canonical reviews with the existing access rules, one review with its next moves and events", async () => {
  const s = seed(5); s.assignments[4].reviewer = SCREENER2;
  s.profiles = [{ email:MANAGER, name:"Boss", role:"manager", active:true }, { email:SCREENER, name:"Asha", role:"reviewer", active:true }, { email:SCREENER2, name:"Ravi", role:"reviewer", active:true }];
  const t = await makeEnv(s); t.env.LIFECYCLE_SYNC = "1";
  const get = async (who, path) => { const r = await t.get(who, path); return { status:r.status, body:await r.json(), header:r.headers.get("x-literasift-contract") }; };
  const c = await get(SCREENER, "/api/v3/contract");
  assert.equal(c.status, 200); assert.ok(c.body.models.Review); assert.ok(c.body.transitions.review.screening); assert.equal(c.header, c.body.version);
  const p1 = await get(MANAGER, "/api/v3/reviews?limit=2");
  assert.equal(p1.body.total, 5); assert.equal(p1.body.items.length, 2); assert.ok(p1.body.nextCursor); assert.equal(p1.body.counts.screening, 5);
  const p2 = await get(MANAGER, "/api/v3/reviews?limit=2&cursor=" + p1.body.nextCursor), p3 = await get(MANAGER, "/api/v3/reviews?limit=2&cursor=" + p2.body.nextCursor);
  const ids = [...p1.body.items, ...p2.body.items, ...p3.body.items].map(x => x.id);
  assert.equal(new Set(ids).size, 5, "pages do not overlap"); assert.equal(p3.body.nextCursor, undefined);
  for (const r of p1.body.items) assert.equal(Review.safeParse(r).ok, true, JSON.stringify(Review.safeParse(r).errors));
  const mine = await get(SCREENER2, "/api/v3/reviews");
  assert.equal(mine.body.total, 1, "a screener sees only their own items"); assert.equal(mine.body.items[0].owner, SCREENER2);
  assert.equal((await get(SCREENER2, "/api/v3/reviews?state=closed")).body.total, 0);
  assert.equal((await get(MANAGER, "/api/v3/reviews?state=bogus")).status, 400, "query parameters are validated");
  const someone = p1.body.items.find(x => x.owner === SCREENER);
  await t.call(SCREENER, "/api/disposition", { id:someone.id, value:"full_text_needed" });
  await flushLifecycle(t.BUCKET);
  const one = await get(SCREENER, "/api/v3/reviews/" + someone.id);
  assert.equal(one.status, 200); assert.equal(one.body.review.state, "full_text_needed"); assert.ok(one.body.next.includes("screening"));
  assert.equal(one.body.events[0].to, "full_text_needed"); assert.ok(one.body.history.length >= 1);
  assert.equal((await get(SCREENER2, "/api/v3/reviews/" + someone.id)).status, 404, "another screener's item is not shown");
  const arts = await get(SCREENER, "/api/v3/articles?q=synthetic");
  assert.equal(arts.body.total, 4); assert.equal(arts.body.items[0].fullText, "missing"); assert.deepEqual(arts.body.items[0].publicationTypes, ["Case Reports"]);
  assert.equal((await get(MANAGER, "/api/v3/articles")).body.total, 5);
});

test("v3 API: the lifecycle check is for managers, reports issues and unexpected moves; the flag switches the API off", async () => {
  const s = seed(2); s.assignments[1] = { ...s.assignments[1], status:"Awaiting QC", qc:{ status:"returned", reviewer:"" } };
  const t = await makeEnv(s);
  const get = async (who, path) => { const r = await t.get(who, path); return { status:r.status, body:await r.json() }; };
  assert.equal((await get(SCREENER, "/api/v3/lifecycle-check")).status, 403);
  const r = await get(MANAGER, "/api/v3/lifecycle-check");
  assert.equal(r.status, 200); assert.equal(r.body.issues.status_awaiting_qc_without_pending_qc, 1); assert.equal(r.body.reviews.screening, 1);
  await t.call(MANAGER, "/api/feature-flags", { id:"v3_api", on:false });
  assert.equal((await get(MANAGER, "/api/v3/reviews")).status, 403);
  assert.equal((await t.call(MANAGER, "/api/v3/reviews", {})).status, 403, "the flag is checked before the method");
});

test("conflict detection: a save with an old revision is refused with the current values; without a revision old clients work as before", async () => {
  const t = await makeEnv(seed(1));
  const get = async (who, path) => (await (await t.get(who, path)).json());
  const id = (await t.state()).assignments[0].id, rev = (await get(SCREENER, "/api/v3/reviews/" + id)).review.rev;
  const first = await t.call(SCREENER, "/api/review", { id, status:"In review", note:"mine", rev });
  assert.equal(first.status, 200); assert.ok(first.body.rev); assert.notEqual(first.body.rev, rev);
  const stale = await t.call(MANAGER, "/api/review", { id, status:"Complete", note:"theirs", rev });
  assert.equal(stale.status, 409); assert.equal(stale.body.conflict, true); assert.equal(stale.body.current.status, "In review"); assert.equal(stale.body.current.by, SCREENER);
  assert.equal((await t.state()).assignments[0].status, "In review", "the stale save changed nothing");
  const fresh = await t.call(MANAGER, "/api/review", { id, status:"Pending", note:"theirs", rev:first.body.rev });
  assert.equal(fresh.status, 200);
  const legacy = await t.call(MANAGER, "/api/review", { id, status:"Pending", note:"" });
  assert.equal(legacy.status, 200, "a save without a revision is accepted");
});

test("PV Nexus link removed: settings no longer keep its address or token, and case checks never call out", async () => {
  const t = await makeEnv({ ...seed(1), settings:{ qcPotentialIcsr:true, countDefault:"publication", pullWeek:"off", pvNexusUrl:"https://pv-nexus.example.org", pvNexusToken:"secret-token" } });
  const saved = await t.call(MANAGER, "/api/settings", { pvNexusUrl:"https://pv-nexus.example.org", pvNexusToken:"another" });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const s = await t.state();
  assert.equal(s.settings.pvNexusUrl, undefined); assert.equal(s.settings.pvNexusToken, undefined);
  const calls = [];
  await withFetch(async url => { calls.push(String(url)); return new Response("{}", { status:500 }); }, async () => {
    const r = await t.call(MANAGER, "/api/case-assess", { data:{ patient:{}, products:[], events:[] } });
    assert.ok(r.status < 500, JSON.stringify(r.body));
    if (r.body.assessment) { assert.doesNotMatch(String(r.body.assessment.engine || ""), /PV Nexus API/); assert.equal(r.body.assessment.remoteError, undefined); }
  });
  assert.equal(calls.filter(u => /pv-nexus/.test(u)).length, 0, "no request reaches a PV Nexus address");
  const page = await (await t.get(MANAGER, "/")).text();
  assert.doesNotMatch(page, /PV Nexus API address/);
});

test("design tokens: every text and border pair meets WCAG AA in light and dark, and the CSS carries both themes and reduced motion", async () => {
  const { contrastReport, tokensCss, contrastRatio, TOKENS } = await import("../worker/modules/design-tokens.js");
  assert.equal(Math.round(contrastRatio("#000000", "#ffffff")), 21);
  for (const theme of ["light", "dark"]) { const failed = contrastReport(theme).filter(r => !r.ok); assert.deepEqual(failed, [], theme + ": " + JSON.stringify(failed)); }
  assert.deepEqual(Object.keys(TOKENS.light).sort(), Object.keys(TOKENS.dark).sort(), "both themes define the same roles");
  const css = tokensCss();
  assert.match(css, /--ls-fg:#142530/); assert.match(css, /\[data-theme=dark\]\{[^}]*--ls-fg:#ebf4f7/); assert.match(css, /prefers-reduced-motion/);
  assert.doesNotMatch(css, /gradient|backdrop-filter/);
});
