// Client portal: a read-only weekly page by a long random link; only a hash is stored; revocable; expires; one client only.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, QC, makeEnv, readZip } from "./helpers.mjs";
import worker from "../worker/index.js";

test("portal link: shows one client's week, Word downloads, nothing for others; revoke and expiry stop it", async () => {
  const d = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
  const t = await makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }, { email: SCREENER, name: "Asha", role: "reviewer", active: true }, { email: QC, name: "Quinn", role: "reviewer", active: true }],
    clients: [{ id: "c1", name: "Navinta" }, { id: "c2", name: "Laurus" }], watches: [{ portfolio: "Navinta", molecule: "carmustine", query: "x", client: "c1" }, { portfolio: "Laurus", molecule: "metformin", query: "y", client: "c2" }],
    articles: { 1: { id: "1", title: "Carmustine PK study" }, 2: { id: "2", title: "Carmustine wafer infections" }, 3: { id: "3", title: "Secret Laurus article" } },
    assignments: [{ id: "a1", pmid: "1", portfolio: "Navinta", molecules: ["carmustine"], reviewer: SCREENER, status: "Pending", ird: d }, { id: "a2", pmid: "2", portfolio: "Navinta", molecules: ["carmustine"], reviewer: SCREENER, status: "Pending", ird: d },
      { id: "a3", pmid: "3", portfolio: "Laurus", molecules: ["metformin"], reviewer: SCREENER, status: "Pending", ird: d }] });
  await t.call(MANAGER, "/api/membership-save", { email: QC, portfolio: "Navinta", role: "qc" });
  await t.call(SCREENER, "/api/disposition", { id: "a1", value: "excluded", reason: "No adverse event", note: "PK only" });
  await t.call(QC, "/api/qc-decision", { id: "a1", decision: "approve", note: "Agree" });
  await t.call(SCREENER, "/api/disposition", { id: "a2", value: "aggregate_safety", note: "Infections in a cohort" });
  assert.equal((await t.call(SCREENER, "/api/portal-link", { client: "c1" })).status, 403);
  const made = (await t.call(MANAGER, "/api/portal-link", { client: "c1", days: 30 })).body;
  assert.match(made.path, /^\/portal\/[A-Za-z0-9_-]{43}$/);
  const st = await t.state(); assert.ok(st.clients[0].portal.hash && !JSON.stringify(st).includes(made.path.slice(8)), "only the hash is stored");
  assert.equal((await (await t.get(MANAGER, "/api/state")).json()).clients[0].portal.hash, undefined, "the hash is not sent to the browser");
  const open = (p) => worker.fetch(new Request("http://localhost" + p), t.env);
  const r = await open(made.path); assert.equal(r.status, 200); const html = await r.text();
  assert.match(html, /Navinta/); assert.match(html, /Carmustine PK study/); assert.match(html, /Carmustine wafer infections/); assert.match(html, /The article discusses PK only without safety information\. Hence, the article is rejected\./);
  assert.doesNotMatch(html, /Secret Laurus article/); assert.doesNotMatch(html, /@example\.org/, "no email addresses");
  assert.match(r.headers.get("content-security-policy"), /default-src 'none'/); assert.equal(r.headers.get("cache-control"), "no-store");
  const w = await open(made.path + "/word?k=rejected"); assert.equal(w.status, 200);
  const wx = readZip(await w.arrayBuffer()).get("word/document.xml").toString("utf8");
  assert.match(wx, /Carmustine PK study/); assert.match(wx, /DE comment: /); assert.match(wx, /QC comment: /);
  assert.doesNotMatch(wx, /Asha|Quinn|Boss|@example/, "no reviewer names in the client's Word file");
  const sx = readZip(await (await open(made.path + "/word?k=safety")).arrayBuffer()).get("word/document.xml").toString("utf8");
  assert.match(sx, /Carmustine wafer infections/); assert.doesNotMatch(sx, /Asha|Quinn|Boss|@example/);
  assert.equal((await open("/portal/" + "A".repeat(43))).status, 404, "made-up links");
  assert.equal((await t.state()).clients[0].portal.views, 3);
  const s2 = await t.state(); s2.clients[0].portal.expires = "2020-01-01"; await t.BUCKET.put("bench.json", JSON.stringify(s2));
  assert.equal((await open(made.path)).status, 404, "expired");
  const again = (await t.call(MANAGER, "/api/portal-link", { client: "c1" })).body;
  assert.equal((await open(made.path)).status, 404, "the old link stops when a new one is made"); assert.equal((await open(again.path)).status, 200);
  await t.call(MANAGER, "/api/portal-link", { client: "c1", action: "revoke" });
  assert.equal((await open(again.path)).status, 404, "revoked");
});
