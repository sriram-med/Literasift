// Enterprise release E2: surveillance completeness and indexing delay. An article recovered later counts as missed only when its PubMed entry date
// fell inside a window the scheduled pull had already searched; early pick-ups and old articles do not count against completeness. Synthetic data only.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, makeEnv, withFetch, fakeNcbi, parseCsv } from "./helpers.mjs";
import { esummaryDates, completenessRows, completenessTotals, median, ncbiDay } from "../worker/modules/completeness.js";

const ago = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const AUTH = { Authorization:"Bearer " + "x".repeat(40) };
const W = { portfolio:"Acme", molecule:"zinc", query:"zinc", client:"c1", startFrom:ago(10) };
const SETTINGS = { qcPotentialIcsr:true, countDefault:"publication", pullWeek:"off" };
const iso = d => d + "T08:00:00.000Z";

test("dates are read from the PubMed summary record", () => {
  assert.equal(ncbiDay("2026/11/03 00:00"), "2026-11-03"); assert.equal(ncbiDay("Nov 2026"), "");
  assert.deepEqual(esummaryDates({ history:[{ pubstatus:"received", date:"2026/01/01" }, { pubstatus:"entrez", date:"2026/11/20 06:00" }], sortpubdate:"2026/09/01 00:00" }), { entrezDate:"2026-11-20", pubSortDate:"2026-09-01" });
  assert.deepEqual(esummaryDates({ history:[{ pubstatus:"pubmed", date:"2026/11/21 06:00" }], epubdate:"2026/11/02" }), { entrezDate:"2026-11-21", pubSortDate:"2026-11-02" });
  assert.deepEqual(esummaryDates({}), {});
  assert.equal(median([5, 1, 3]), 3); assert.equal(median([1, 2, 3, 4]), 3); assert.equal(median([]), null);
});

test("classification: missed inside a reconciled window, early pick-up after the last window, other before it; delays and completeness", () => {
  const w = { portfolio:"Acme", molecule:"zinc" };
  const state = {
    articles:{
      "1":{ entrezDate:"2026-11-02", pubSortDate:"2026-11-01" }, "2":{ entrezDate:"2026-11-03", pubSortDate:"2026-09-01" }, "3":{ entrezDate:"2026-11-04", pubSortDate:"2026-11-04" },
      "4":{ entrezDate:"2026-11-12", pubSortDate:"2026-11-12" }, "5":{ entrezDate:"2026-10-01", pubSortDate:"2026-10-01" }, "6":{ entrezDate:"2026-11-05", pubSortDate:"2026-11-05" }
    },
    runs:[
      { portfolio:"Acme", molecule:"zinc", mode:"monitor", from:"2026-11-01", to:"2026-11-07", ids:["1", "2", "6"], status:"Imported", time:iso("2026-11-08") },
      // 3: recovered by the sweep although its entry date was in the searched window, so missed. 4: picked up before its window was searched. 5: older than any window.
      // 6: also imported by a PMID list, but the scheduled search had it, so it is not recovered at all.
      { portfolio:"Acme", molecule:"zinc", mode:"pmids", query:"PMID list (4 requested)", from:"2026-11-12", to:"2026-11-12", ids:["3", "4", "5", "6"], status:"Imported", time:iso("2026-11-12") },
      { portfolio:"Other", molecule:"zinc", mode:"pmids", query:"PMID list (1 requested)", ids:["9"], status:"Imported", time:iso("2026-11-12") }
    ]
  };
  const [r] = completenessRows(state, [w], { from:"2026-11-01", to:"2026-11-30", outstanding:() => 2, clientName:() => "Client" });
  assert.equal(r.windows, 1); assert.equal(r.outstanding, 2); assert.equal(r.scheduledFound, 3);
  assert.equal(r.missedByScheduled, 1); assert.deepEqual(r.missedPmids, ["3"]);
  assert.equal(r.earlyPickUps, 1); assert.equal(r.otherRecovered, 1);
  assert.equal(r.completeness, 75);
  assert.equal(r.lateIndexed, 1); assert.deepEqual(r.latePmids, [{ pmid:"2", days:63 }]);
  assert.equal(r.datedArticles, 6); assert.equal(r.medianDelayDays, 0);
  // A run made before the report period is left out.
  const [old] = completenessRows(state, [w], { from:"2026-11-10", to:"2026-11-30" });
  assert.equal(old.scheduledFound, 0); assert.equal(old.windows, 0);
  assert.equal(completenessTotals([r, r]).completeness, 75);
});

test("end to end: the scheduled pull stores entry dates, continuous surveillance recovers an article it missed, and the report counts it", async () => {
  const d = ago(1), records = [{ pmid:"46100001", date:d, pub:ago(40) }];
  const t = await makeEnv({ clients:[{ id:"c1", name:"Acme" }], watches:[W], settings:{ ...SETTINGS, flags:{ continuous_surveillance:true } } });
  const ncbi = fakeNcbi(records);
  await withFetch(ncbi.handler, async () => {
    let b, n = 0; do { b = (await t.call("", "/api/scheduled", {}, AUTH)).body; } while (b.remaining && ++n < 20);
    let s = await t.state();
    assert.equal(s.articles["46100001"].entrezDate, d); assert.equal(s.articles["46100001"].pubSortDate, ago(40));
    assert.ok(s.runs.some(r => r.mode === "monitor" && r.status === "Imported" && r.from <= d && r.to >= d), "the day was searched on schedule");
    // PubMed now returns a second article with the same entry date (it was not returned to the scheduled search); continuous surveillance brings it in.
    records.push({ pmid:"46100002", date:d });
    const c = (await t.call("", "/api/scheduled", { continuous:true }, AUTH)).body.continuous; assert.equal(c.added, 1);
  });
  const rep = await t.call(MANAGER, "/api/surveillance-completeness", {});
  assert.equal(rep.status, 200, JSON.stringify(rep.body));
  const row = rep.body.rows.find(r => r.molecule === "zinc");
  assert.equal(row.scheduledFound, 1); assert.equal(row.missedByScheduled, 1); assert.deepEqual(row.missedPmids, ["46100002"]);
  assert.equal(row.completeness, 50); assert.equal(row.lateIndexed, 1); assert.equal(row.client, "Acme");
  assert.equal(rep.body.totals.missedByScheduled, 1);
  const csv = await t.raw(MANAGER, "/api/surveillance-completeness", { csv:true });
  assert.match(csv.headers.get("Content-Type"), /text\/csv/);
  const rows = parseCsv((await csv.text()).replace(/^﻿/, "")); assert.equal(rows[1][1], "zinc"); assert.equal(rows[1][14], "46100002");
});

test("access: a screener cannot read the report, and switching its flag off refuses it", async () => {
  const t = await makeEnv({ clients:[{ id:"c1", name:"Acme" }], watches:[W] });
  assert.equal((await t.call(SCREENER, "/api/surveillance-completeness", {})).status, 403);
  assert.equal((await t.call(MANAGER, "/api/surveillance-completeness", {})).status, 200);
  await t.call(MANAGER, "/api/feature-flags", { id:"completeness_report", on:false });
  const off = await t.call(MANAGER, "/api/surveillance-completeness", {});
  assert.equal(off.status, 403); assert.match(off.body.error, /switched off/);
});
