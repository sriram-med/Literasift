// Pull week Monday to Sunday, and the alert e-mail's search adopted from the e-mail's own dates.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, makeEnv, fakeNcbi, withFetch } from "./helpers.mjs";
import worker from "../worker/index.js";

const ist = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
const add = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const wd = d => ((new Date(d + "T00:00:00Z").getUTCDay() + 6) % 7) + 1;

test("the scheduler pulls complete Monday-to-Sunday weeks only, one window per week, and every client is pulled on Monday", async () => {
  const yesterday = add(ist(), -1), through = add(yesterday, -(wd(yesterday) % 7)), start = add(through, -20);   // three weeks back, Monday
  assert.equal(wd(start), 1); assert.equal(wd(through), 7);
  const t = await makeEnv({ settings: { qcPotentialIcsr: true, countDefault: "publication" }, clients: [{ id: "c", name: "Acme", startFrom: start, schedule: { every: "daily", time: "00:00" } }], watches: [{ portfolio: "Acme", molecule: "metformin", query: "((metformin))", names: [], client: "c" }] });
  const ncbi = fakeNcbi([{ pmid: "71", date: add(start, 2) }, { pmid: "72", date: through }, { pmid: "73", date: add(through, 1) }]);
  await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/scheduled", { force: true }));
  const st = await t.state(), runs = st.runs.filter(r => r.mode === "monitor" || !r.mode);
  const wins = runs.flatMap(r => r.windows || []).map(w => [w.from, w.to]).sort((a, b) => a[0].localeCompare(b[0]));
  assert.ok(wins.length >= 3, JSON.stringify(wins));
  for (const [f, to] of wins) { assert.equal(wd(f), 1, "starts on Monday " + f); assert.equal(wd(to), 7, "ends on Sunday " + to); }
  assert.equal(wins[wins.length - 1][1], through, "nothing after the last complete Sunday");
  assert.ok(st.articles["71"] && st.articles["72"]); assert.ok(!st.articles["73"], "the unfinished week waits");
  const s = (await t.call(MANAGER, "/api/scheduler-status", {})).body.perClient.find(c => c.id === "c");
  assert.deepEqual([s.schedule.every, s.schedule.weekday], ["weekly", 1]); assert.equal(wd(s.nextPull.slice(0, 10)), 1);
});

test("an uploaded alert e-mail's search is remembered and counts from the first day the e-mail covers", async () => {
  const sent = ist(), search = '"Calcium hydroxide*" OR "TRIPLE A CAL"';
  const parsed = { search, name: "Weekly-Calcium", subject: "What's new for '" + search + "' in PubMed", sent, pmids: ["43100001"], total: 1, listed: 1, window: null };
  const t = await makeEnv({ settings: { qcPotentialIcsr: true, countDefault: "publication" }, clients: [{ id: "c", name: "Acme" }], watches: [{ portfolio: "Acme", molecule: "Calcium", query: "calcium", names: [], client: "c", versions: [{ version: 1, query: "calcium", effectiveFrom: "0000-00-00" }, { version: 2, query: "calcium x", effectiveFrom: sent }] }] });
  const r = (await t.call(MANAGER, "/api/alert-emails", { client: "c", files: [{ name: "c.eml", parsed }] })).body.results[0];
  assert.equal(r.adopted, true, JSON.stringify(r));
  const w = (await t.state()).watches[0], last = w.versions[w.versions.length - 1];
  assert.equal(w.customQuery, search); assert.equal(last.effectiveFrom, add(sent, -7), "from the e-mail's first day");
  assert.equal(worker.searchSpec(await t.state(), w, {}).query, search);
  // the pull of the e-mail's week runs the e-mail's search
  const at = w.versions.slice().sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom)).filter(v => v.effectiveFrom <= add(sent, -5)).pop();
  assert.equal(at.query, search);
  // uploading the same e-mail again changes nothing
  const again = (await t.call(MANAGER, "/api/alert-emails", { client: "c", files: [{ name: "c.eml", parsed }] })).body.results[0];
  assert.equal(again.same, true); assert.equal((await t.state()).watches[0].versions.length, w.versions.length);
});
