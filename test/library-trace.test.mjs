import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, fakeNcbi, withFetch, makeEnv } from "./helpers.mjs";

const dAgo = n => new Date(Date.now() + 5.5 * 3600000 - n * 86400000).toISOString().slice(0, 10);
const down = ncbi => async (url, init) => /eutils/.test(String(url)) ? ncbi.handler(url, init) : Promise.reject(new Error("evidence source unavailable (test)"));

test("library trace explains, per molecule of a client, why it has or has no folder", async () => {
  const t = await makeEnv({ clients:[{ id:"c1", name:"Synthetic Client" }], settings:{ autoPullFrom:dAgo(6), pullWeek:"off" },
    watches:[{ portfolio:"Synthetic Client", molecule:"leflunomide", query:"x", client:"c1" } ] });
  await withFetch(down(fakeNcbi([{ pmid:"39200001", date:dAgo(5), title:"Leflunomide liver injury" }])), () => t.call(MANAGER, "/api/scheduled", { force:true }));
  { const s = await t.state(); s.watches.push({ portfolio:"Synthetic Client", molecule:"never pulled", query:"y", client:"c1" }); await t.BUCKET.put("bench.json", JSON.stringify(s)); }
  let r = (await t.call(MANAGER, "/api/library-trace", { client:"c1" })).body;
  const row = m => r.molecules.find(x => x.molecule === m);
  assert.equal(row("leflunomide").folderArticles, 1); assert.equal(row("leflunomide").reason, "");
  assert.equal(row("never pulled").folderArticles, 0); assert.match(row("never pulled").reason, /No pull has stored an article/);
  // the article is deleted from the library: the molecule's folder is gone, and the trace says why
  const del = await t.call(MANAGER, "/api/library-delete", { pmids:["39200001"], reason:"Synthetic test: removed from the library" });
  assert.equal(del.status, 200, JSON.stringify(del.body));
  r = (await t.call(MANAGER, "/api/library-trace", { client:"c1" })).body;
  assert.equal(row("leflunomide").folderArticles, 0); assert.match(row("leflunomide").reason, /removed afterwards/, row("leflunomide").reason);
  assert.equal((await t.call(SCREENER, "/api/library-trace", { client:"c1" })).status, 403);
});
