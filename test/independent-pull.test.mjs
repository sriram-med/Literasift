import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/index.js";
import { MANAGER, makeEnv, fakeNcbi, withFetch } from "./helpers.mjs";
const quarter = {from:"2026-01-01",to:"2026-03-31"};
const a = {from:"2026-01-01",to:"2026-02-28"};
const b = {from:"2026-02-15",to:"2026-03-31"};
const {verifiedPmidSet, independentPullSet}=worker.sptk;
const result=(ids)=>({count:String(ids.length),idlist:ids});
test("valid zero is not missing count",()=>{assert.deepEqual(verifiedPmidSet(result([])),[]);assert.equal(verifiedPmidSet({idlist:[]}),null);});
test("reject duplicate, invalid, incomplete or excess identifiers",()=>{for(const x of [{count:2,idlist:["1","1"]},{count:1,idlist:["bad"]},{count:2,idlist:["1"]},{count:1,idlist:["1","2"]}])assert.equal(verifiedPmidSet(x),null);});
test("exact term is preferred",async()=>{const out=await independentPullSet({windows:[]},"exact",2,async q=>{assert.equal(q,"exact");return result(["1","2"]);});assert.equal(out.independent,true);assert.deepEqual(out.ids,["1","2"]);});
test("large pull replays each saved term and unions overlap",async()=>{const out=await independentPullSet({...quarter,windows:[{...a,term:"old A",pmids:["1"]},{...b,term:"old B",pmids:["2"]}]},"whole",20000,async q=>result(q==="old A"?["1","3"]:["2","3"]));assert.equal(out.independent,true);assert.deepEqual(out.ids,["1","3","2"]);});
test("failure or truncated answer falls back explicitly",async()=>{const out=await independentPullSet({...quarter,windows:[{...a,term:"A",pmids:["1"]},{...b,term:"B",pmids:["2"]}]},"",null,async q=>q==="A"?result(["3"]):{count:3,idlist:["2"]});assert.equal(out.independent,false);assert.deepEqual(out.ids,["1","2"]);});
test("request budget prevents unbounded replays",async()=>{let calls=0;const out=await independentPullSet({...quarter,windows:[{...a,term:"A"},{...b,term:"B"}]},"",null,async()=>{calls++;return result([]);},1);assert.equal(calls,0);assert.equal(out.independent,false);});

test("no independent replay when any part of the requested date range is omitted", async () => {
  for (const spans of [
    [{from:"2026-01-01",to:"2026-01-31"}],
    [{from:"2026-01-02",to:"2026-03-31"}],
    [{from:"2026-01-01",to:"2026-02-17"},{from:"2026-02-19",to:"2026-03-31"}],
    [{from:"2026-01-01",to:"2026-02-30"},{from:"2026-03-01",to:"2026-03-31"}],
  ]) {
    let calls = 0;
    const proof = await independentPullSet({...quarter,windows:spans.map(w=>({...w,term:"window",pmids:["71"]}))},"whole",20000,async()=>{calls++;return result(["71"]);});
    assert.equal(calls,0); assert.equal(proof.independent,false);
    assert.deepEqual(proof.ids,["71"]); assert.match(proof.warnings.join(" "),/full requested date range/);
  }
});
test("repair endpoint downgrades a persisted partial-quarter plan that claimed to be complete", async () => {
  const runId = "64fca1f2-866c-412c-ac48-acde51ed6321", pmid = "71";
  const t = await makeEnv({ articles:{[pmid]:{id:pmid,title:"Existing citation"}}, runs:[{
    ...quarter, id:runId, portfolio:"Calcium", molecule:"calcium acetate", dateField:"pdat", coverage:"reconciled",
    windows:[{from:"2026-01-01",to:"2026-01-31",term:"january",state:"reconciled",expected:1,pmids:[pmid]}], ids:[pmid], retrieved:1,
  }], assignments:[{id:"assignment",pmid,portfolio:"Calcium",molecules:["calcium acetate"],reviewer:"reviewer@example.org",status:"Rejected"}] });
  const ncbi = fakeNcbi([]);
  const r = await withFetch(ncbi.handler,()=>t.call(MANAGER,"/api/run-repair",{runId}));
  assert.equal(r.status,200,JSON.stringify(r.body)); assert.equal(r.body.after.independent,false);
  assert.match(r.body.after.warnings.join(" "),/full requested date range/);
  assert.deepEqual(ncbi.calls,[]);
  const after = await t.state();
  assert.equal(after.runs[0].coverage,"partial");
  assert.equal(after.assignments.length,1); assert.equal(after.assignments[0].status,"Rejected"); assert.equal(after.assignments[0].reviewer,"reviewer@example.org");
});
