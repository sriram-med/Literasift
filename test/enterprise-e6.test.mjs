// Enterprise release E6: the Insights dashboard beside the lists (All Assignments, My Queue, Screened). The page sends the ids of the list it shows;
// the charts count exactly those items and the server returns the ids a chart click leaves, so the list and the chart always agree. Synthetic data.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, SCREENER2, makeEnv } from "./helpers.mjs";

const PROFILES = [{ email:MANAGER, name:"Boss", role:"manager", active:true }, { email:SCREENER, name:"Asha", role:"reviewer", active:true }, { email:SCREENER2, name:"Ravi", role:"reviewer", active:true }];
const art = (id, abstract) => ({ id, title:"Synthetic case " + id, abstract, caseFacts:{ concomitants:[] } });
const asg = (id, pmid, reviewer, mol = "drugx") => ({ id, pmid, portfolio:"Acme", molecules:[mol], reviewer, status:"Pending" });

async function setup() {
  const t = await makeEnv({ profiles:PROFILES,
    articles:{ "1":art("1", "A woman with rheumatoid arthritis was given intravenous drugx. Hepatitis developed 10 days later."),
      "2":art("2", "Oral drugx was prescribed for psoriasis."), "3":art("3", "A man received subcutaneous drugy for asthma."), "4":art("4", "Drugx was given orally for psoriasis.") },
    assignments:[asg("a1", "1", SCREENER), asg("a2", "2", SCREENER), asg("a3", "3", SCREENER2, "drugy"), asg("a4", "4", SCREENER)] });
  await t.call(MANAGER, "/api/evidence", {});   // reads route, timing and indication from the text
  return t;
}

test("/api/insights with ids: charts count only the listed items and every matching id comes back", async () => {
  const t = await setup();
  const all = (await t.call(MANAGER, "/api/insights", { source:"articles" })).body;
  assert.equal(all.total, 4);
  const r = (await t.call(MANAGER, "/api/insights", { source:"articles", ids:["a1", "a2", "a4"], idsOnly:true })).body;
  assert.equal(r.total, 3); assert.equal(r.matched, 3);
  assert.deepEqual(r.rows.map(x => x.id).sort(), ["a1", "a2", "a4"]);
  assert.deepEqual(Object.keys(r.rows[0]), ["id"], "idsOnly trims the rows");
  // A chart click (here the indication) narrows within the list, never outside it.
  const ps = (await t.call(MANAGER, "/api/insights", { source:"articles", ids:["a1", "a2"], indication:"psoriasis", idsOnly:true })).body;
  assert.deepEqual(ps.rows.map(x => x.id), ["a2"]);
  const route = (await t.call(MANAGER, "/api/insights", { source:"articles", ids:["a1", "a2", "a3", "a4"], route:"042" })).body;
  assert.deepEqual(route.rows.map(x => x.id), ["a1"], "intravenous only");
  assert.ok(route.charts.routes.length >= 1);
});

test("/api/insights with ids never shows items the viewer may not see", async () => {
  const t = await setup();
  const r = (await t.call(SCREENER2, "/api/insights", { source:"articles", ids:["a1", "a2", "a3", "a4"], idsOnly:true })).body;
  assert.deepEqual(r.rows.map(x => x.id), ["a3"]);
  assert.equal(r.total, 1);
});

test("/api/insights with ids returns every matching row, not just the first 300", async () => {
  const articles = {}, assignments = [];
  for (let i = 0; i < 320; i++) { articles[String(1000 + i)] = art(String(1000 + i), "Drugx was given."); assignments.push(asg("b" + i, String(1000 + i), SCREENER)); }
  const t = await makeEnv({ profiles:PROFILES, articles, assignments });
  const r = (await t.call(MANAGER, "/api/insights", { source:"articles", ids:assignments.map(a => a.id), idsOnly:true })).body;
  assert.equal(r.rows.length, 320);
  assert.equal((await t.call(MANAGER, "/api/insights", { source:"articles" })).body.rows.length, 300, "the Insights tab keeps its 300-row table");
});
