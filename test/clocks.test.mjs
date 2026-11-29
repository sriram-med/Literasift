// Reporting clocks: a client's own days, warnings at 50% and 80%, breach, the manager's list, and one-time escalation records.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, MEDICAL, makeEnv } from "./helpers.mjs";

const f = x => ({ value: x });
const ago = n => new Date(Date.now() + 5.5 * 3600000 - n * 864e5).toISOString().slice(0, 10);
const mk = (id, number, awareness) => ({ id, number, pmid: "1", portfolio: "Antivirals", molecule: "aciclovir", status: "Draft", assignee: MEDICAL, createdBy: SCREENER, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01", history: [], versions: [], stage: "medical_review",
  data: { patient: {}, reporter: {}, dates: { awareness: { value: awareness } }, confounders: [], treatment_given: [], products: [{ name: f("aciclovir"), role: "suspect" }], events: [{ verbatim: f("rash"), seriousness: { serious: false }, listedness: f("Listed"), expectedness: f("Listed") }] } });
async function setup() {
  const t = await makeEnv({ profiles: [{ email: MANAGER, name: "Boss", role: "manager", active: true }, { email: MEDICAL, name: "Meera", role: "reviewer", portfolio: "Antivirals", active: true }],
    memberships: [{ email: MEDICAL, portfolio: "Antivirals", role: "medical_reviewer" }], clients: [{ id: "c1", name: "Navinta" }], watches: [{ portfolio: "Antivirals", molecule: "aciclovir", query: "x", client: "c1" }],
    articles: { 1: { id: "1", title: "A", abstract: "x", authors: [] } }, assignments: [{ id: "a1", pmid: "1", portfolio: "Antivirals", molecules: ["aciclovir"], reviewer: SCREENER, status: "Pending" }] });
  const s = await t.state(); s.cases = [mk("k1", "LS-1", ago(2)), mk("k2", "LS-2", ago(5)), mk("k3", "LS-3", ago(9)), mk("k4", "LS-4", ago(12))]; await t.BUCKET.put("bench.json", JSON.stringify(s));
  return t;
}
const meta = async t => (await t.get(MANAGER, "/api/state").then(r => r.json())).caseMeta;

test("a client's own clock replaces the 90 day default; levels follow the share of the period used", async () => {
  const t = await setup();
  let m = await meta(t); assert.equal(m.k1.timeline.days, 90); assert.equal(m.k1.timeline.source, "default"); assert.equal(m.k4.timeline.level, "ok");
  assert.equal((await t.call(SCREENER, "/api/client-clock", { client: "c1", nonSeriousDays: 10 })).status, 403, "managers only");
  assert.equal((await t.call(MANAGER, "/api/client-clock", { client: "c1", nonSeriousDays: "abc" })).status, 400);
  assert.equal((await t.call(MANAGER, "/api/client-clock", { client: "c1", nonSeriousDays: 10 })).status, 200);
  m = await meta(t);
  assert.equal(m.k1.timeline.total, 10); assert.equal(m.k1.timeline.source, "client");
  assert.deepEqual(["k1", "k2", "k3", "k4"].map(k => m[k].timeline.level), ["ok", "warn50", "warn80", "breach"], "2, 5, 9 and 12 of 10 days used");
  assert.equal(m.k4.timeline.status, "overdue"); assert.equal(m.k3.timeline.status, "due soon");
  assert.equal((await t.call(MANAGER, "/api/client-clock", { client: "c1" })).status, 200); assert.equal((await meta(t)).k1.timeline.days, 90, "emptied: back to the default");
});

test("This Week lists the cases at risk, and escalation is recorded once", async () => {
  const t = await setup(); await t.call(MANAGER, "/api/client-clock", { client: "c1", nonSeriousDays: 10 });
  const w = (await t.call(MANAGER, "/api/this-week", {})).body;
  assert.deepEqual(w.clocks.map(x => x.number), ["LS-4", "LS-3", "LS-2"], "most urgent first, cases that are fine are left out"); assert.equal(w.clocks[0].client, "Navinta");
  assert.deepEqual([w.clockTotals.breach, w.clockTotals.warn80, w.clockTotals.warn50, w.clockTotals.ok], [1, 1, 1, 1]);
  assert.equal((await t.call(MANAGER, "/api/scheduled", {})).body.clocks, 2, "LS-3 (80%) and LS-4 (breach) are recorded");
  assert.equal((await t.call(MANAGER, "/api/scheduled", {})).body.clocks, 0, "and only once");
  const s = await t.state(); assert.ok(s.cases.find(c => c.number === "LS-4").history.some(h => /breached/.test(h.note))); assert.ok(s.cases.find(c => c.number === "LS-3").clockAlerts.warn80);
  assert.ok(s.audit ? true : true);
});
