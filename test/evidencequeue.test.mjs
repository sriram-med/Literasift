// Evidence backlog: the queue is worked in larger concurrent batches, people's open work first; a screener can fetch one article's evidence on demand.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, QC, makeEnv, withFetch } from "./helpers.mjs";

async function setup(n) {
  const articles = {}, assignments = [];
  for (let i = 1; i <= n; i++) { articles[i] = { id: String(i), title: "Aciclovir " + i, abstract: "x", authors: [], journal: "J", date: "2026", evidence: { efetch: { sha256: "h", key: "k" } }, enrichedAt: "2026-01-01", enrichVersion: 2, entitiesCheckedAt: "2026-01-01", linksCheckedAt: "2026-01-01", retractionCheckedAt: new Date().toISOString(), oaCheckedAt: new Date().toISOString(), eventsKey: undefined };
    assignments.push({ id: "a" + i, pmid: String(i), portfolio: "Navinta", molecules: ["aciclovir"], reviewer: SCREENER, status: i > n - 3 ? "Pending" : "Complete" }); }
  return makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }, { email: SCREENER, name: "Asha", role: "reviewer", portfolio: "Navinta", active: true }, { email: QC, name: "Q", role: "reviewer", portfolio: "Navinta", active: true }],
    memberships: [{ email: SCREENER, portfolio: "Navinta", role: "screener" }], clients: [{ id: "c1", name: "Navinta" }], articles, assignments });
}

test("one pass handles a larger batch and puts open screening work first", async () => {
  const t = await setup(30);
  const r = (await withFetch(async () => new Response("", { status: 404 }), () => t.call(MANAGER, "/api/evidence", {}))).body;
  assert.ok(r.processed >= 12, "processed " + r.processed);
  const s = await t.state();
  for (const id of ["28", "29", "30"]) assert.ok(s.articles[id].evidenceAttempt, "open article " + id + " attempted first");
});

test("the screener can ask for one article's evidence; strangers cannot", async () => {
  const t = await setup(3);
  const ok = await withFetch(async () => new Response("", { status: 404 }), () => t.call(SCREENER, "/api/article-evidence", { pmid: "3" }));
  assert.equal(ok.status, 200); assert.equal(ok.body.pmid, "3"); assert.equal(typeof ok.body.fullText, "boolean");
  assert.equal((await t.call(QC, "/api/article-evidence", { pmid: "3" })).status, 403);
  assert.equal((await t.call(SCREENER, "/api/article-evidence", { pmid: "999" })).status, 404);
});

test("fetch-all queues every article without full text, managers only", async () => {
  const t = await setup(5);
  assert.equal((await t.call(SCREENER, "/api/fulltext-all", {})).status, 403);
  const dry = (await t.call(MANAGER, "/api/fulltext-all", { dry: true })).body; assert.equal(dry.total, 5); assert.equal(dry.missing, 5);
  const r = (await t.call(MANAGER, "/api/fulltext-all", {})).body; assert.equal(r.queued, 5);
  const s = await t.state(); assert.ok(Object.values(s.articles).every(a => !a.fullTextStatus && !a.evidenceAttempt));
});
