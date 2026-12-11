// Notices are not repeated (roadmap F5, Release 2.4): the same notice for the same person and item, while unread and under a day old,
// is merged into one with a count. Synthetic data only.
import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/index.js";
import { MANAGER, SCREENER, SCREENER2, makeEnv } from "./helpers.mjs";

const T0 = "2026-12-01T05:00:00.000Z", later = h => new Date(Date.parse(T0) + h * 3600000).toISOString();

test("pushNote merges an unread repeat for the same person and item, and keeps everything else apart", () => {
  const d = {}, note = { kind:"clock", title:"Clock 80% used: C-1", text:"Reporting due 2026-12-09, 2 days left", tab:"This Week" };
  worker.pushNote(d, "a@example.org", note, T0);
  worker.pushNote(d, "a@example.org", note, later(3));
  assert.equal(d.notifications.length, 1, "a repeat within a day is not added again");
  assert.equal(d.notifications[0].repeats, 2); assert.equal(d.notifications[0].at, later(3), "it carries the newest time"); assert.equal(d.notifications[0].firstAt, T0);
  worker.pushNote(d, "b@example.org", note, later(3));
  assert.equal(d.notifications.length, 2, "another person gets their own notice");
  worker.pushNote(d, "a@example.org", { ...note, title:"Clock breached: C-1" }, later(4));
  assert.equal(d.notifications.length, 3, "a different notice is kept");
  worker.pushNote(d, "a@example.org", note, later(25));
  assert.equal(d.notifications.filter(n => n.to === "a@example.org" && n.title === note.title).length, 2, "after a day it is a new notice");
  d.notifications.forEach(n => { n.read = true; });
  worker.pushNote(d, "a@example.org", note, later(26));
  assert.equal(d.notifications.filter(n => n.to === "a@example.org" && !n.read).length, 1, "once read, a repeat is new again");
  worker.pushNote(d, "c@example.org", { ...note, key:"k1" }, later(27)); worker.pushNote(d, "c@example.org", { ...note, key:"k2" }, later(27));
  assert.equal(d.notifications.filter(n => n.to === "c@example.org").length, 2, "notices about different items stay apart even with the same words");
  assert.equal(d.notifications.at(-1).to, "c@example.org");
  const e = {}; worker.pushNote(e, "a@example.org", note, T0); worker.pushNote(e, "a@example.org", { ...note, title:"Other" }, later(1)); worker.pushNote(e, "a@example.org", note, later(2));
  assert.equal(e.notifications.at(-1).title, note.title, "a merged repeat moves to the top of the list");
});

test("work handed back and forth is announced once while unread, and the email is not repeated", async () => {
  const t = await makeEnv({ profiles:[{ email:MANAGER, name:"Boss", role:"manager", active:true }, { email:SCREENER, name:"Asha", role:"reviewer", active:true, capacity:99 }, { email:SCREENER2, name:"Ravi", role:"reviewer", active:true, capacity:99 }],
    articles:{ 38000001:{ id:"38000001", title:"Synthetic one", abstract:"x", authors:[] }, 38000002:{ id:"38000002", title:"Synthetic two", abstract:"x", authors:[] } },
    assignments:[{ id:"a1", pmid:"38000001", portfolio:"P", molecules:["x"], reviewer:SCREENER, status:"Pending" }] });
  const sent = []; t.env.SEND_MAIL = async m => { sent.push(m); };
  const tick = () => t.call(MANAGER, "/api/scheduled", {});
  const move = async (id, to) => { const s = await t.state(); s.assignments.find(a => a.id === id).reviewer = to; await t.BUCKET.put("bench.json", JSON.stringify(s)); };
  const mine = async who => (await t.call(who, "/api/notifications", {})).body;
  assert.equal((await tick()).body.notified, 0, "the first tick only records");
  const s = await t.state(); s.assignments.push({ id:"a2", pmid:"38000002", portfolio:"P", molecules:["x"], reviewer:SCREENER, status:"Pending" }); await t.BUCKET.put("bench.json", JSON.stringify(s));
  assert.equal((await tick()).body.notified, 1);
  assert.equal(sent.filter(m => m.to === SCREENER).length, 1);
  await move("a2", SCREENER2); await tick();
  await move("a2", SCREENER); await tick();
  let n = await mine(SCREENER);
  assert.equal(n.unread, 1, "the same article handed back is one notice, not two"); assert.equal(n.items[0].repeats, 2);
  assert.equal(sent.filter(m => m.to === SCREENER).length, 1, "and one email");
  assert.equal((await mine(SCREENER2)).unread, 1, "the other screener was told about it while they held it");
  // a different article is a separate notice
  const s2 = await t.state(); s2.articles["38000003"] = { id:"38000003", title:"Synthetic three", abstract:"x", authors:[] }; s2.assignments.push({ id:"a3", pmid:"38000003", portfolio:"P", molecules:["x"], reviewer:SCREENER, status:"Pending" }); await t.BUCKET.put("bench.json", JSON.stringify(s2));
  await tick(); n = await mine(SCREENER); assert.equal(n.unread, 2, "new work is still announced");
  // once read, handing it back again is news again
  await t.call(SCREENER, "/api/notifications-read", { all:true });
  await move("a2", SCREENER2); await tick(); await move("a2", SCREENER); await tick();
  assert.equal((await mine(SCREENER)).unread, 1);
});
