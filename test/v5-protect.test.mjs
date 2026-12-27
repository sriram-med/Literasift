// LiteraSift 5.0 Phase 1: signed and issued records are kept (flag protect_signed_records, on). Synthetic data only.
import test from "node:test";
import assert from "node:assert/strict";
import { makeEnv, MANAGER } from "./helpers.mjs";

const signedCase = (id, extra = {}) => ({ id, number:"LS-" + id, pmid:"1", portfolio:"P1", molecule:"m1", status:"Approved", versions:[], history:[], data:{}, locked:true, approval:{ hash:"h", status:"approved" }, signatures:[{ id:"sig-" + id, signer_id:MANAGER, signed_at:"2026-12-01T00:00:00Z", meaning:"case_approve", superseded:null }], ...extra });

test("an approved or signed case cannot be purged or deleted, even from the archive; an unsigned one still can", async () => {
  const t = await makeEnv({ watches:[{ portfolio:"P1", molecule:"m1", query:"m1" }] });
  const s = await t.state(); s.articles = { 1:{ id:"1", title:"x" } };
  s.cases = [signedCase("s1"), signedCase("s2", { archived:{ at:"2026-12-02T00:00:00Z", by:MANAGER, reason:"old", category:"Other" } }), { id:"u1", number:"LS-u1", pmid:"1", portfolio:"P1", status:"Draft", versions:[], history:[], data:{} }];
  await t.BUCKET.put("bench.json", JSON.stringify(s));
  const p = await t.call(MANAGER, "/api/cases-purge", { ids:["s1"], reason:"Free some space now", confirm:"LS-s1", acknowledgeSigned:true });
  assert.equal(p.status, 409, JSON.stringify(p.body)); assert.deepEqual(p.body.protected, ["LS-s1"]);
  const d = await t.call(MANAGER, "/api/cases-delete", { ids:["s2"], reason:"Pulled in error", confirm:"LS-s2" });
  assert.equal(d.status, 409, JSON.stringify(d.body)); assert.match(d.body.error, /cannot be deleted/);
  assert.equal((await t.call(MANAGER, "/api/cases-purge", { ids:["u1"], quick:true })).status, 200, "an unsigned draft can still be removed");
  const st = await t.state(); assert.deepEqual(st.cases.map(c => c.id).sort(), ["s1", "s2"]);
});

test("articles in an issued client pack are not deleted from the Library, and an issued PADER cannot be deleted", async () => {
  const t = await makeEnv({ watches:[{ portfolio:"P1", molecule:"m1", query:"m1" }] });
  const s = await t.state(); s.articles = { 501:{ id:"501", title:"issued" }, 502:{ id:"502", title:"free" } };
  s.assignments = [{ id:"a1", pmid:"501", portfolio:"P1", molecules:["m1"], status:"Complete" }, { id:"a2", pmid:"502", portfolio:"P1", molecules:["m1"], status:"Pending" }];
  s.issuedPacks = [{ id:"pk1", client:"c1", from:"2026-12-01", to:"2026-12-07", pmids:["501"] }];
  s.paderReports = [{ id:"pd1", engine:"pader-fda-2", issuedAt:"2026-12-10T00:00:00Z", meta:{}, parts:{} }];
  await t.BUCKET.put("bench.json", JSON.stringify(s));
  const r = await t.call(MANAGER, "/api/library-delete", { pmids:["501", "502"], reason:"Remove the test folder" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const st = await t.state(); assert.ok(st.articles["501"], "the issued article is kept"); assert.ok(!st.articles["502"], "the other one is deleted");
  const pd = await t.call(MANAGER, "/api/pader", { action:"delete", id:"pd1" });
  assert.equal(pd.status, 409, JSON.stringify(pd.body)); assert.ok((await t.state()).paderReports.some(x => x.id === "pd1"));
});
