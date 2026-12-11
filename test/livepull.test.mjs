// Scheduled pull visibility: every run of the scheduler is recorded (even when nothing was waiting), and Background tasks shows the last check and what the next pull brings in.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, makeEnv, withFetch, fakeNcbi } from "./helpers.mjs";

const ago = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

test("a forced scheduled pull is recorded in the scheduler's run list with the articles it brought in", async () => {
  const t = await makeEnv({ clients:[{ id:"c1", name:"Acme" }], watches:[{ portfolio:"Acme", molecule:"zinc", query:"zinc", client:"c1", startFrom:ago(20) }] });
  const ncbi = fakeNcbi([{ pmid:"43600001", date:ago(10) }]);
  let body = {}, n = 0;
  await withFetch(ncbi.handler, async () => { do { body = (await t.call(MANAGER, "/api/scheduled", { force:true, client:"c1" })).body; } while (body.remaining > 0 && ++n < 30); });
  const d = (await t.call(MANAGER, "/api/background-tasks", {})).body;
  const pulls = d.scheduler.pulls;
  assert.ok(Array.isArray(pulls) && pulls.length > 0, JSON.stringify(d.scheduler));
  assert.ok(pulls.some(p => p.kind === "manual" && p.clients.includes("Acme")), JSON.stringify(pulls));
  assert.ok(pulls.reduce((k, p) => k + (p.articles || 0), 0) >= 1, JSON.stringify(pulls));
  const again = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/scheduled", { force:true, client:"c1" }));
  assert.equal(again.status, 200);
  const p2 = (await t.call(MANAGER, "/api/background-tasks", {})).body.scheduler.pulls[0];
  assert.ok(p2.note && /already pulled/.test(p2.note), "a pull with nothing waiting says so: " + JSON.stringify(p2));
});

test("Background tasks reports when the scheduler last looked for due pulls and what each client's next pull covers", async () => {
  const t = await makeEnv({ clients:[{ id:"c1", name:"Acme" }], watches:[{ portfolio:"Acme", molecule:"zinc", query:"zinc", client:"c1", startFrom:ago(20) }] });
  await t.call("Bearer " + t.env.RUN_TOKEN, "/api/scheduled", { probe:true }).catch(() => {});
  const d = (await t.call(MANAGER, "/api/background-tasks", {})).body;
  assert.ok("lastCheckAt" in d.scheduler && "weekMode" in d.scheduler, JSON.stringify(d.scheduler));
  const c = d.clients.find(x => x.id === "c1");
  assert.ok("nextCovers" in c, JSON.stringify(c));
});

test("a running flag left over from a restart does not show as pulling", async () => {
  const old = new Date(Date.now() - 90 * 60000).toISOString();
  const t = await makeEnv({ clients:[{ id:"c1", name:"Acme" }], watches:[{ portfolio:"Acme", molecule:"zinc", query:"zinc", client:"c1", startFrom:ago(20) }], scheduler:{ beats:[], running:true, lastBeatAt:old } });
  const d = (await t.call(MANAGER, "/api/background-tasks", {})).body;
  assert.equal(d.scheduler.running, false, JSON.stringify(d.scheduler));
  const live = (await t.call(MANAGER, "/api/pulls-live", {})).body;
  assert.equal(live.running, 0, JSON.stringify(live));
});

test("a scheduled pull shows as one live pull from its first batch to its last, and stays listed as finished", async () => {
  const t = await makeEnv({ settings: { qcPotentialIcsr: true, countDefault: "publication", pullWeek: "off" }, clients:[{ id:"c1", name:"Acme", schedule:{ every:"weekly", weekday:1, time:"00:00" } }], watches:[{ portfolio:"Acme", molecule:"zinc", query:"zinc", client:"c1", startFrom:ago(30) }] });   // free schedule, so the run does not depend on the weekday the suite runs
  const ncbi = fakeNcbi([{ pmid:"43700001", date:ago(3) }, { pmid:"43700002", date:ago(10) }]);
  const auth = { Authorization:"Bearer " + "x".repeat(40) };
  let seenRunning = false, b, n = 0;
  await withFetch(async (url, init) => {
    // look at the live list while PubMed is being asked, as a page would
    if (!seenRunning) { const l = (await t.call(MANAGER, "/api/pulls-live", {})).body; seenRunning = l.pulls.some(p => p.kind === "auto" && p.state === "running" && p.clientName === "Acme"); }
    return ncbi.handler(url, init);
  }, async () => { do { b = (await t.call("", "/api/scheduled", {}, auth)).body; } while (b.remaining && ++n < 20); });
  assert.ok(seenRunning, "the automatic pull is listed as running while it pulls");
  const after = (await t.call(MANAGER, "/api/pulls-live", {})).body, p = after.pulls.find(x => x.kind === "auto");
  assert.ok(p, JSON.stringify(after)); assert.equal(p.state, "done"); assert.equal(after.running, 0);
  assert.equal(p.molecules[0].molecule, "zinc"); assert.equal(p.molecules[0].stage, "done"); assert.equal(p.molecules[0].articles, 2);
});
