import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, makeEnv } from "./helpers.mjs";
import { FILTER_KEYS, rowMatches } from "../worker/modules/queue-filter.js";

// Every filter the All Assignments page offers must be applied by the shared filters (a filter that changes nothing is a broken control).
test("every All Assignments filter control is one the shared filters apply", async () => {
  const t = await makeEnv({ clients:[{ id:"u", name:"USV" }], watches:[{ portfolio:"USV", molecule:"m", query:"m", client:"u" }],
    articles:{ 1:{ pmid:"1", title:"T" } }, assignments:[{ id:"a", pmid:"1", portfolio:"USV", molecules:["m"], status:"Pending" }] });
  const html = await (await t.get(MANAGER, "/")).text();
  const i = html.indexOf("function queueView(items){"), j = html.indexOf("\n}\n", i), src = html.slice(i, j);
  const keys = [...new Set([...src.matchAll(/sel\("([a-zA-Z]+)"/g)].map(m => m[1]))];
  assert.ok(keys.length >= 10, keys.join(","));
  for (const k of keys) assert.ok(FILTER_KEYS.includes(k), "the filter " + k + " is offered but not applied");
});

test("access, full text, source, country and events filter on the article", () => {
  const ctx = { today:"2026-12-27", me:"x", oneLc:false, LC:{}, pendingEvidence:new Set() }, a = { id:"a", pmid:"1", status:"Pending", molecules:[] };
  const art = { oaCheckedAt:"2026-12-01", oaIsOpen:true, fullTextKey:"k", source:"EMA", affiliationCountry:"India", imeCount:2, caseFacts:{ minimum:{ verdict:"Valid ICSR candidate" } } };
  const yes = f => assert.equal(rowMatches(a, art, f, ctx), true, JSON.stringify(f)), no = f => assert.equal(rowMatches(a, art, f, ctx), false, JSON.stringify(f));
  yes({ oa:"open" }); no({ oa:"closed" }); no({ oa:"unchecked" }); yes({ ft:"stored" }); no({ ft:"none" });
  yes({ source:"other" }); no({ source:"pubmed" }); yes({ country:"India" }); no({ country:"Unknown" });
  yes({ ime:"ime" }); yes({ ime:"icsr" }); no({ ime:"ime" , oa:"closed" });
  assert.equal(rowMatches(a, {}, { country:"Unknown" }, ctx), true); assert.equal(rowMatches(a, {}, { ime:"icsr" }, ctx), false); assert.equal(rowMatches(a, {}, { oa:"unchecked" }, ctx), true);
});

test("/api/assignments applies the article filters too", async () => {
  const t = await makeEnv({ clients:[{ id:"u", name:"USV" }], watches:[{ portfolio:"USV", molecule:"m", query:"m", client:"u" }],
    articles:{ 1:{ pmid:"1", title:"A", fullTextKey:"k", affiliationCountry:"India" }, 2:{ pmid:"2", title:"B" } },
    assignments:[{ id:"a", pmid:"1", portfolio:"USV", molecules:["m"], status:"Pending" }, { id:"b", pmid:"2", portfolio:"USV", molecules:["m"], status:"Pending" }] });
  assert.deepEqual((await t.call(MANAGER, "/api/assignments", { ft:"stored" })).body.rows.map(r => r.id), ["a"]);
  assert.deepEqual((await t.call(MANAGER, "/api/assignments", { country:"Unknown" })).body.rows.map(r => r.id), ["b"]);
});
