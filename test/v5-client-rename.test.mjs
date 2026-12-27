import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, makeEnv } from "./helpers.mjs";

test("a client is renamed in place: same id, molecules, articles and roles follow, the old name is kept as history, and the rename is audited", async () => {
  const t = await makeEnv({ profiles:[{ email:MANAGER, name:"Boss", role:"manager", active:true }, { email:SCREENER, name:"Asha", role:"reviewer", active:true }],
    clients:[{ id:"k1", name:"Acme" }], watches:[{ portfolio:"Acme", client:"k1", molecule:"aciclovir", query:"q" }],
    memberships:[{ email:SCREENER, portfolio:"Acme", role:"screener" }],
    articles:{ 1:{ id:"1", title:"T" } }, assignments:[{ id:"a1", pmid:"1", portfolio:"Acme", molecules:["aciclovir"], reviewer:SCREENER, status:"Pending" }], schema:{ grouping:"client" } });
  const r = await t.call(MANAGER, "/api/client-save", { id:"k1", name:"Acme Pharma Ltd" });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.id, "k1"); assert.deepEqual(r.body.renamed, { from:"Acme", to:"Acme Pharma Ltd" });
  const s = await t.state(), c = s.clients.find(x => x.id === "k1");
  assert.equal(s.clients.length, 1); assert.equal(c.name, "Acme Pharma Ltd"); assert.equal(c.formerNames[0].name, "Acme");
  assert.equal(s.watches[0].client, "k1"); assert.equal(s.watches[0].portfolio, "Acme Pharma Ltd");
  assert.equal(s.assignments[0].portfolio, "Acme Pharma Ltd"); assert.equal(s.assignments[0].reviewer, SCREENER);
  assert.ok(s.memberships.some(m => m.email === SCREENER && m.portfolio === "Acme Pharma Ltd"), "the screener's role moves with the name");
  const mine = (await (await t.get(SCREENER, "/api/state")).json()).assignments; assert.ok(mine.some(a => a.id === "a1"), "the screener still sees the article");
  const log = (await t.call(MANAGER, "/api/audit", { action:"client" })).body.entries;
  assert.ok(log.some(e => e.action === "client.renamed" && /Acme/.test(e.detail) && /Acme Pharma Ltd/.test(e.detail)), JSON.stringify(log.map(e => [e.action, e.detail])));
  assert.equal((await t.call(MANAGER, "/api/client-save", { id:"nope", name:"X" })).status, 404, "renaming a client that does not exist creates nothing");
  assert.equal((await t.state()).clients.length, 1);
});

test("a rename keeps the client's contact and note when the form sends only the name", async () => {
  const t = await makeEnv({ clients:[{ id:"k1", name:"Acme", contact:"pv@acme.test", note:"Key account" }], watches:[], schema:{ grouping:"client" } });
  await t.call(MANAGER, "/api/client-save", { id:"k1", name:"Acme Two" });
  const c = (await t.state()).clients[0]; assert.equal(c.contact, "pv@acme.test"); assert.equal(c.note, "Key account");
});

test("the Clients page offers Rename beside each client", async () => {
  const h = await (await (await makeEnv()).get(MANAGER, "/")).text();
  assert.match(h, /data-route="client-save" class="cc-rename"/);
});
