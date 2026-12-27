import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, SCREENER, QC, MEDICAL, makeEnv } from "./helpers.mjs";

const PROFILES = [{ email: MANAGER, name: "Boss", role: "manager", active: true }, { email: SCREENER, name: "Asha", role: "reviewer", portfolio: "Antivirals", active: true, capacity: 50 }, { email: QC, name: "Quinn", role: "reviewer", portfolio: "Antivirals", active: true, capacity: 50 }, { email: MEDICAL, name: "Meera", role: "reviewer", portfolio: "Antivirals", active: true, capacity: 50 }];
const MEMB = [{ email: MEDICAL, portfolio: "Antivirals", role: "medical_reviewer" }, { email: QC, portfolio: "Antivirals", role: "qc" }];
const REC = { title: "Aciclovir neurotoxicity in renal failure", doi: "10.1000/v5sync", year: "2026", abstract: "A 70-year-old woman with renal failure received aciclovir and developed confusion on day 3." };

test("Send to Synchrony does not overwrite a rejection someone recorded in screening", async () => {
  const t = await makeEnv({ profiles: PROFILES, memberships: MEMB, settings: { syncMode: "active", automation: { smpc: false } } });
  const first = await t.call(SCREENER, "/api/synchrony-import", { portfolio: "Antivirals", molecule: "aciclovir", record: REC });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const pmid = first.body.pmid;
  // Someone later records a rejection in screening (simulated directly in storage).
  const s = await t.state(), a = s.assignments.find(x => x.pmid === pmid); a.disposition = { value: "excluded", reason: "No adverse event", by: QC, at: new Date().toISOString() }; await t.BUCKET.put("bench.json", JSON.stringify(s));
  const again = await t.call(SCREENER, "/api/synchrony-import", { portfolio: "Antivirals", molecule: "aciclovir", record: REC });
  assert.equal(again.status, 409, JSON.stringify(again.body));
  assert.equal((await t.state()).assignments.find(x => x.pmid === pmid).disposition.value, "excluded");
});

test("where the client's QC policy checks every potential ICSR, Send to Synchrony waits for QC and prepares no draft", async () => {
  const t = await makeEnv({ profiles: PROFILES, memberships: MEMB, settings: { syncMode: "active", automation: { smpc: false }, qcPotentialIcsr: true } });
  const r = await t.call(SCREENER, "/api/synchrony-import", { portfolio: "Antivirals", molecule: "aciclovir", record: REC });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.qc, "pending"); assert.equal(r.body.drafts.length, 0);
  const a = (await t.state()).assignments.find(x => x.pmid === r.body.pmid);
  assert.equal(a.status, "Awaiting QC"); assert.equal(a.qc.status, "pending"); assert.equal(a.disposition.by, SCREENER);
  assert.ok(a.history.some(h => /Sent to Synchrony/.test(h.note)), "the decision is in the article's history");
});
