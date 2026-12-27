// LiteraSift 5.0 Phase 1: one alert reconciliation for e-mails, TXT, CSV and pasted lists; "not yet resolved" instead of a guess; no exact-match claim
// unless the alert's query, date basis and whole PMID list are known. Synthetic PubMed answers only.
import test from "node:test";
import assert from "node:assert/strict";
import { makeEnv, fakeNcbi, withFetch, MANAGER } from "./helpers.mjs";

const dAgo = n => new Date(Date.now() + 5.5 * 3600000 - n * 86400000).toISOString().slice(0, 10);
const W1 = { portfolio:"Antivirals", molecule:"aciclovir", query:'"aciclovir"[tiab]', client:"k1" };
async function setup() {
  const t = await makeEnv({ watches:[W1] });
  const s = await t.state(); s.clients = [{ id:"k1", name:"Acme" }]; await t.BUCKET.put("bench.json", JSON.stringify(s));
  return t;
}
const model = (term, r) => term.includes("[all fields]") ? r.named !== false : term.includes("aciclovir") ? r.q !== false : true;

test("an article already held before the alert's dates is 'previously stored', every class carries the spec's label, and no exact match is claimed without the alert's query and basis", async () => {
  const t = await setup(), d = dAgo(3), old = dAgo(30);
  await withFetch(fakeNcbi([{ pmid:"201", date:old }]).handler, () => t.call(MANAGER, "/api/pull-client", { client:"k1", from:old, to:old, dateField:"crdt" }));
  const s = await t.state(); s.articles["201"].firstSeenAt = old + "T06:00:00.000Z"; await t.BUCKET.put("bench.json", JSON.stringify(s));
  const ncbi = fakeNcbi([{ pmid:"201", date:d, dates:{ crdt:d, edat:d, dp:d, mhda:d } }, { pmid:"202", date:d }], { matches:model });
  const r = await withFetch(ncbi.handler, () => t.call(MANAGER, "/api/se/reconcile", { client:"k1", from:dAgo(6), to:dAgo(1), text:"201, 202" }));
  assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 300));
  const by = Object.fromEntries(r.body.rows.map(x => [x.pmid, x]));
  assert.equal(by["201"].class, "previously stored PMID"); assert.equal(by["201"].label, "Previously stored PMID");
  assert.equal(by["202"].label, "Missed PMID");
  assert.equal(r.body.exactMatch.claimed, false); assert.ok(r.body.exactMatch.unknown.some(x => /query/.test(x))); assert.ok(r.body.exactMatch.unknown.some(x => /basis/.test(x)));
});

test("with the alert's own query, basis and every PMID held, an exact match is claimed; a PubMed check that does not answer leaves rows 'not yet resolved'", async () => {
  const t = await setup(), d = dAgo(3);
  await withFetch(fakeNcbi([{ pmid:"301", date:d }]).handler, () => t.call(MANAGER, "/api/pull-client", { client:"k1", from:d, to:d, dateField:"crdt" }));
  const probe = await withFetch(fakeNcbi([{ pmid:"301", date:d }], { matches:model }).handler, () => t.call(MANAGER, "/api/se/reconcile", { client:"k1", from:dAgo(6), to:dAgo(1), text:"301" }));
  const basis = probe.body.exactMatch.clientBasis[0];
  const ok = await withFetch(fakeNcbi([{ pmid:"301", date:d }], { matches:model }).handler, () => t.call(MANAGER, "/api/se/reconcile", { client:"k1", from:dAgo(6), to:dAgo(1), text:"301", alertQuery:'"aciclovir"[tiab]', alertBasis:basis }));
  assert.equal(ok.status, 200, JSON.stringify(ok.body).slice(0, 300));
  assert.equal(ok.body.rows[0].class, "matched"); assert.equal(ok.body.exactMatch.claimed, true, JSON.stringify(ok.body.exactMatch));
  // PubMed answers no count for the membership checks: the PMID is not given a final class.
  const down = fakeNcbi([{ pmid:"302", date:d }], { answer:term => /\[uid\]/.test(term) ? { count:undefined } : null });
  const r = await withFetch(down.handler, () => t.call(MANAGER, "/api/se/reconcile", { client:"k1", from:dAgo(6), to:dAgo(1), text:"302" }));
  assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 300));
  assert.equal(r.body.rows[0].class, "not yet resolved"); assert.equal(r.body.summary.unresolved, 1); assert.equal(r.body.exactMatch.claimed, false);
});

test("a PubMed alert e-mail goes through the same reconciliation, and a list shorter than the alert's total is never an exact match", async () => {
  const t = await setup(), d = dAgo(3);
  await withFetch(fakeNcbi([{ pmid:"40100001", date:d }]).handler, () => t.call(MANAGER, "/api/pull-client", { client:"k1", from:d, to:d, dateField:"crdt" }));
  // The shape of a My NCBI alert e-mail (as in test/alertemail.test.mjs): it says 2 citations but links only one PMID.
  const eml = ["From: My NCBI <efback@ncbi.nlm.nih.gov>", "Subject: =?UTF-8?Q?What=27s_new_for_=27aciclovir=27_in_PubMed?=", "Date: Sun, 20 Dec 2026 12:51:16 +0000", "MIME-Version: 1.0", 'Content-Type: multipart/alternative; boundary="b1"', "", "--b1", "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: quoted-printable", "",
    "<html><body><p>Sender's message: Weekly</p><p>Sent on Sunday, 2026 December 20</p><p>Search: aciclovir View complete results in PubMed</p>", '<a href=3D"https://pubmed.ncbi.nlm.nih.gov/?term=3D40100001&amp;sort=3D">View</a>', '<a href=3D"https://pubmed.ncbi.nlm.nih.gov/40100001/">t</a>', "<p>2 citations</p></body></html>", "--b1--", ""].join("\r\n");
  const r = await withFetch(fakeNcbi([{ pmid:"40100001", date:d }], { matches:model }).handler, () => t.call(MANAGER, "/api/se/reconcile", { client:"k1", from:dAgo(6), to:dAgo(1), eml, alertBasis:"crdt" }));
  assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 400));
  assert.deepEqual(r.body.rows.map(x => x.pmid), ["40100001"]);
  assert.ok(r.body.alert, "the alert's own details are reported");
  assert.equal(r.body.alert.total, 2); assert.equal(r.body.alert.linked, 1);
  assert.equal(r.body.exactMatch.claimed, false); assert.ok(r.body.exactMatch.unknown.some(x => /whole PMID list/.test(x)), JSON.stringify(r.body.exactMatch));
});
