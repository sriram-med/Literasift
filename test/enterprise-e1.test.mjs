// Enterprise release E1: feature flags (defaults, role access, audit), continuous 15-minute surveillance (independent of the scheduled pull, no duplicates),
// and the medical-context features switched off by their flags.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, makeEnv, withFetch, fakeNcbi } from "./helpers.mjs";

const today = () => new Date().toISOString().slice(0, 10);
const ago = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const AUTH = { Authorization:"Bearer " + "x".repeat(40) };
const W = { portfolio:"Acme", molecule:"zinc", query:"zinc", client:"c1", startFrom:ago(10) };

test("feature flags: safe defaults, only a manager changes them, every change is audited and the chain still verifies", async () => {
  const t = await makeEnv();
  const list = (await t.call(SCREENER, "/api/feature-flags", {})).body.flags, by = id => list.find(f => f.id === id);
  assert.equal(by("continuous_surveillance").on, false, "continuous surveillance starts switched off");
  assert.equal(by("placebo_context").on, true); assert.equal(by("interaction_check").on, true);
  assert.equal((await t.call(SCREENER, "/api/feature-flags", { id:"continuous_surveillance", on:true })).status, 403);
  const set = await t.call(MANAGER, "/api/feature-flags", { id:"continuous_surveillance", on:true });
  assert.equal(set.status, 200); assert.equal(set.body.flags.find(f => f.id === "continuous_surveillance").on, true);
  assert.equal((await t.call(MANAGER, "/api/feature-flags", { id:"no_such_flag", on:true })).status, 400);
  const s = await t.state(); assert.equal(s.settings.flags.continuous_surveillance, true);
  const v = await t.call(MANAGER, "/api/audit-verify", {}); assert.equal(v.body.ok, true, JSON.stringify(v.body));
  const log = (await t.call(MANAGER, "/api/audit", {})).body; assert.ok(JSON.stringify(log).includes("flag.set"), "the change is in the audit trail");
});

test("feature flags: switching off the medical-context features refuses their endpoints", async () => {
  const t = await makeEnv();
  await t.call(MANAGER, "/api/feature-flags", { id:"placebo_context", on:false });
  await t.call(MANAGER, "/api/feature-flags", { id:"interaction_check", on:false });
  assert.equal((await t.call(MANAGER, "/api/placebo-adjusted", { drug:"zinc", event:"rash" })).status, 403);
  assert.equal((await t.call(MANAGER, "/api/interaction-check", { drugs:["zinc", "iron"] })).status, 403);
});

test("continuous surveillance: off by default, then finds a new article within the cadence without recording coverage; the scheduled pull still reconciles and nothing is duplicated", async () => {
  const t = await makeEnv({ clients:[{ id:"c1", name:"Acme" }], watches:[{ ...W }], settings:{ qcPotentialIcsr:true, countDefault:"publication", pullWeek:"off" } });
  const ncbi = fakeNcbi([{ pmid:"45100001", date:today() }, { pmid:"45100002", date:ago(1) }, { pmid:"45100003", date:ago(5) }]);
  await withFetch(ncbi.handler, async () => {
    let probe = (await t.call("", "/api/scheduled", { probe:true }, AUTH)).body; assert.equal(probe.continuous, 0, "nothing runs while the flag is off");
    let c = (await t.call("", "/api/scheduled", { continuous:true }, AUTH)).body.continuous; assert.equal(c.checked, 0);
    await t.call(MANAGER, "/api/feature-flags", { id:"continuous_surveillance", on:true });
    probe = (await t.call("", "/api/scheduled", { probe:true }, AUTH)).body; assert.equal(probe.continuous, 1);
    c = (await t.call("", "/api/scheduled", { continuous:true }, AUTH)).body.continuous;
    assert.equal(c.checked, 1); assert.equal(c.added, 2, "today's and yesterday's articles arrive at once");
    let s = await t.state();
    assert.ok(s.assignments.some(a => a.pmid === "45100001") && s.assignments.some(a => a.pmid === "45100002"));
    assert.ok(s.runs.every(r => r.mode === "pmids"), "discovery is recorded only as a PMID import, which never counts as coverage");
    c = (await t.call("", "/api/scheduled", { continuous:true }, AUTH)).body.continuous; assert.equal(c.checked, 0, "not again within 15 minutes");
    // the scheduled pull searches its whole window independently
    let b, n = 0; do { b = (await t.call("", "/api/scheduled", {}, AUTH)).body; } while (b.remaining && ++n < 20);
    s = await t.state();
    const ids = s.assignments.map(a => a.pmid).sort();
    assert.deepEqual(ids, ["45100001", "45100002", "45100003"].filter(id => ids.includes(id)).sort());
    assert.equal(new Set(ids).size, ids.length, "no article is assigned twice");
    assert.ok(ids.includes("45100003"), "the scheduled pull brought in the older article discovery did not look at");
    assert.ok(s.runs.some(r => r.mode === "monitor"), "the scheduled pull ran its own search");
  });
});

test("continuous surveillance: only the run token or a manager can start a pass; a screener cannot", async () => {
  const t = await makeEnv({ clients:[{ id:"c1", name:"Acme" }], watches:[{ ...W }], settings:{ flags:{ continuous_surveillance:true } } });
  const r = await withFetch(fakeNcbi([]).handler, () => t.call(SCREENER, "/api/scheduled", { continuous:true }));
  assert.ok(r.status === 403 || r.status === 401 || !r.body.continuous, JSON.stringify(r.body).slice(0, 200));
  const s = await t.state(); assert.ok(!s.continuous, "nothing ran");
});

test("continuous surveillance: a paused client and a switched-off molecule are not searched", async () => {
  const t = await makeEnv({ clients:[{ id:"c1", name:"Acme", autoPull:false }, { id:"c2", name:"Beta" }], watches:[{ ...W }, { portfolio:"Beta", molecule:"iron", query:"iron", client:"c2", auto:false }], settings:{ flags:{ continuous_surveillance:true } } });
  const probe = (await t.call("", "/api/scheduled", { probe:true }, AUTH)).body; assert.equal(probe.continuous, 0);
});

test("coverage: a PMID-list import (sweep, alert e-mail, discovery), old or new, never marks its day as searched", async () => {
  const d = ago(2);
  const old = { id:"r-old", source:"PubMed", portfolio:"Acme", molecule:"zinc", from:d, to:d, count:1, ids:["1"], time:new Date().toISOString(), query:"PMID list (1 requested)", status:"Imported" };
  const t = await makeEnv({ clients:[{ id:"c1", name:"Acme" }], watches:[{ ...W, startFrom:d }], runs:[old], settings:{ qcPotentialIcsr:true, countDefault:"publication", pullWeek:"off" } });
  const ncbi = fakeNcbi([{ pmid:"45200001", date:d }]);
  await withFetch(ncbi.handler, async () => { let b, n = 0; do { b = (await t.call("", "/api/scheduled", {}, { Authorization:"Bearer " + "x".repeat(40) })).body; } while (b.remaining && ++n < 20); });
  const s = await t.state();
  assert.ok(s.runs.some(r => r.mode === "monitor" && r.from <= d && r.to >= d), "the day was searched by the scheduled pull, not skipped");
  assert.ok(s.assignments.some(a => a.pmid === "45200001"));
});
