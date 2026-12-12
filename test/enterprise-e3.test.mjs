// Enterprise release E3: the state version history stores only what changed (content-addressed collections), converts older full copies
// a few at a time with a byte-for-byte check, can be expanded back for an older release, and stays correct under concurrent writers on separate connections.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { SqliteBucket, splitState } from "../server/sqlitestore.mjs";

const dbFile = async () => join(await mkdtemp(join(tmpdir(), "ls-e3-")), "state.db");
const text = async o => o && await o.text();
const bigState = n => ({ profiles:[{ email:"boss@example.org", role:"manager", active:true }], settings:{ n }, runs:[],
  articles:Object.fromEntries(Array.from({ length:400 }, (_, i) => [String(46000000 + i), { id:String(46000000 + i), title:"Synthetic article " + i, abstract:"x".repeat(300) }])) });

test("splitState: exact rebuild only; anything else is stored whole", () => {
  const doc = '{"a":1,"b":[1,2],"c":{"d":"é "},"__proto__":{"x":1}}';
  const parts = splitState(doc); assert.ok(parts); assert.deepEqual(parts.map(p => p[0]), ["a", "b", "c", "__proto__"]);
  assert.equal(splitState(JSON.stringify({ a:1 }, null, 2)), null, "pretty-printed JSON is not split");
  assert.equal(splitState("[1,2]"), null); assert.equal(splitState("not json"), null); assert.equal(splitState('{"a":1,"a":2}'), null, "duplicate keys are not split");
});

test("a write stores only the collections that changed; every version rebuilds byte for byte; rollback and diff work", async () => {
  const s = new SqliteBucket(await dbFile(), null), written = [];
  for (let i = 0; i < 21; i++) { const doc = JSON.stringify(bigState(i)); written.push(doc); await s.put("bench.json", doc); }
  const v = s.versions(); assert.equal(v.length, 21);
  assert.deepEqual(v[0].changed, ["settings"], "only the settings changed in the last write");
  assert.deepEqual(v[20].changed, ["profiles", "settings", "runs", "articles"]);
  for (const r of v) assert.equal(s.stateAt(r.version).toString(), written[r.version - 1]);
  const h = s.check().history; assert.equal(h.fullCopies, 0); assert.equal(h.manifests, 21);
  assert.ok(h.bytes < 2 * written[0].length, "21 versions take less than two full copies (" + h.bytes + " bytes, document " + written[0].length + ")");
  assert.deepEqual(s.diff(1, 21).changed.map(c => c.part), ["settings"]);
  await s.rollbackState(1);
  assert.equal(await text(await s.get("bench.json")), written[0]); assert.match(s.versions()[0].note, /rollback to version 1/);
  await assert.rejects(() => s.rollbackState(999), /No such state version/);
  assert.ok(s.check().ok); s.close();
});

test("full copies from an earlier release are converted a few per write, checked, and keep their version numbers; a document that cannot be split is kept whole", async () => {
  const file = await dbFile(), docs = [JSON.stringify(bigState(1)), JSON.stringify(bigState(2)), JSON.stringify(bigState(3), null, 2), "[\"not an object\"]", JSON.stringify(bigState(5)), JSON.stringify(bigState(6)), JSON.stringify(bigState(7))];
  // The table layout written by the release before E3.
  const old = new DatabaseSync(file);
  old.exec("CREATE TABLE state_history (version INTEGER PRIMARY KEY AUTOINCREMENT, etag TEXT NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL, at TEXT NOT NULL, note TEXT)");
  for (const d of docs) old.prepare("INSERT INTO state_history (etag, size, data, at, note) VALUES (?, ?, ?, ?, ?)").run("e", d.length, Buffer.from(d), new Date().toISOString(), null);
  old.close();
  const s = new SqliteBucket(file, null);
  assert.equal(s.versions().length, 7); assert.equal(s.stateAt(3).toString(), docs[2], "old versions are readable before conversion");
  await s.put("bench.json", JSON.stringify(bigState(8)));
  let h = s.check().history; assert.equal(h.fullCopies, 2, "five converted on the first write"); assert.equal(s.versions()[0].version, 8);
  assert.deepEqual(s.versions()[0].changed, ["settings"], "the first new version is compared with the newest full copy");
  await s.put("bench.json", JSON.stringify(bigState(9)));
  h = s.check().history; assert.equal(h.fullCopies, 0); assert.equal(h.manifests, 9);
  docs.forEach((d, i) => assert.equal(s.stateAt(i + 1).toString(), d, "version " + (i + 1) + " rebuilds exactly"));
  assert.deepEqual(s.versions(9).find(r => r.version === 4).changed, ["(whole document)"]);
  s.close();
});

test("expand-history writes full copies back for an older release; compact-history converts them again; nothing is lost either way", async () => {
  const file = await dbFile(), s = new SqliteBucket(file, null), docs = [];
  for (let i = 0; i < 5; i++) { docs.push(JSON.stringify(bigState(i))); await s.put("bench.json", docs[i]); }
  assert.deepEqual(s.expandHistory(), { expanded:5 }); s.close();
  // What an earlier release reads.
  const raw = new DatabaseSync(file);
  assert.deepEqual(raw.prepare("SELECT version, data FROM state_history ORDER BY version").all().map(r => [r.version, Buffer.from(r.data).toString()]), docs.map((d, i) => [i + 1, d]));
  assert.equal(raw.prepare("SELECT value FROM meta WHERE name = 'history_format'").get().value, "1"); raw.close();
  const t = new SqliteBucket(file, null), c = t.compactHistory();
  assert.equal(c.converted, 5); assert.ok(c.bytesAfter < c.bytesBefore / 2, JSON.stringify(c));
  docs.forEach((d, i) => assert.equal(t.stateAt(i + 1).toString(), d));
  await t.put("bench.json", JSON.stringify(bigState(9))); assert.equal(t.versions()[0].version, 6); t.close();
});

test("old versions beyond the retention limit are removed and parts no version uses are collected", async () => {
  const s = new SqliteBucket(await dbFile(), null, { keepVersions:5, gcEvery:5 });
  for (let i = 0; i < 12; i++) await s.put("bench.json", JSON.stringify({ settings:{ i }, big:"y".repeat(5000 + i) }));
  const v = s.versions(); assert.equal(v.length, 5); assert.equal(v[0].version, 12); assert.equal(v[4].version, 8);
  assert.equal(s.stateAt(v[v.length - 1].version).toString(), JSON.stringify({ settings:{ i:v[v.length - 1].version - 1 }, big:"y".repeat(5000 + v[v.length - 1].version - 1) }));
  assert.ok(s.check().history.parts <= 2 * 10, "unused parts were collected"); s.close();
});

test("concurrency: 40 writers on two separate connections lose no update, every version rebuilds, and the database stays intact", async () => {
  const file = await dbFile(), a = new SqliteBucket(file, null), b = new SqliteBucket(file, null);
  await a.put("bench.json", JSON.stringify({ settings:{}, items:[] }));
  const writer = async (store, id) => {
    for (let attempt = 0; attempt < 200; attempt++) {
      const cur = await store.get("bench.json"), state = JSON.parse(await cur.text()); state.items.push(id);
      if (await store.put("bench.json", JSON.stringify(state), { onlyIf:{ etagMatches:cur.etag } })) return attempt;
      await new Promise(r => setTimeout(r, Math.random() * 5));
    }
    throw new Error("writer " + id + " never won");
  };
  const retries = await Promise.all(Array.from({ length:40 }, (_, i) => writer(i % 2 ? a : b, "w" + i)));
  const final = JSON.parse(await text(await b.get("bench.json")));
  assert.deepEqual([...final.items].sort(), Array.from({ length:40 }, (_, i) => "w" + i).sort(), "no lost update");
  assert.ok(retries.some(n => n > 0), "the writers really did contend");
  const vs = a.versions(); assert.equal(vs.length, 41);
  for (const r of vs) assert.equal(JSON.parse(a.stateAt(r.version).toString()).items.length, r.version - 1);
  assert.ok(a.check().ok); a.close(); b.close();
});

test("concurrency: the worker's audit chain stays valid with two server processes writing to one database", async () => {
  const { default: worker } = await import("../worker/index.js");
  const file = await dbFile(), a = new SqliteBucket(file, null), b = new SqliteBucket(file, null);
  await a.put("bench.json", JSON.stringify({ profiles:[{ email:"boss@example.org", name:"Boss", role:"manager", active:true }], runs:[], settings:{}, watches:[], articles:{}, assignments:[] }));
  const ea = { BUCKET:a, RUN_TOKEN:"x".repeat(40) }, eb = { BUCKET:b, RUN_TOKEN:"x".repeat(40) };
  await Promise.all(Array.from({ length:16 }, (_, i) => worker.audit(i % 2 ? ea : eb, { by:"system", action:"pull.run", target:"t" + i })));
  const chain = await worker.verifyAuditChain(ea); assert.equal(chain.ok, true, JSON.stringify(chain)); assert.equal(chain.entries_checked, 16);
  a.close(); b.close();
});

test("the Backups panel lists recent state versions and what each changed; screeners cannot see it", async () => {
  const { default: worker } = await import("../worker/index.js");
  const s = new SqliteBucket(await dbFile(), null), env = { BUCKET:s, RUN_TOKEN:"x".repeat(40) };
  await s.put("bench.json", JSON.stringify({ profiles:[{ email:"boss@example.org", name:"Boss", role:"manager", active:true }, { email:"asha@example.org", name:"Asha", role:"screener", active:true }], runs:[], settings:{}, watches:[], articles:{}, assignments:[] }));
  const call = (who, path, body = {}) => worker.fetch(new Request("http://localhost" + path, { method:"POST", headers:{ "oai-authenticated-user-email":who, "Content-Type":"application/json" }, body:JSON.stringify(body) }), env);
  assert.equal((await call("boss@example.org", "/api/feature-flags", { id:"continuous_surveillance", on:true })).status, 200);
  const r = await (await call("boss@example.org", "/api/backup-status")).json();
  assert.ok(r.history.versions.length >= 2); assert.ok(r.history.versions[0].changed.includes("settings"), JSON.stringify(r.history.versions[0]));
  assert.equal(r.history.stats.fullCopies, 0); assert.ok(r.history.stats.manifests >= 2);
  assert.equal((await call("asha@example.org", "/api/backup-status")).status, 403);
  s.close();
});

test("after a rollback to a release before E3, the older release numbers its versions after ours and nothing it wrote is lost", async () => {
  const file = await dbFile(), s = new SqliteBucket(file, null);
  for (let i = 0; i < 3; i++) await s.put("bench.json", JSON.stringify(bigState(i)));
  s.close();
  // The older release appends a full copy with AUTOINCREMENT.
  const old = new DatabaseSync(file), doc = JSON.stringify(bigState(77));
  old.prepare("INSERT INTO state_history (etag, size, data, at, note) VALUES (?, ?, ?, ?, ?)").run("e", doc.length, Buffer.from(doc), new Date().toISOString(), "older release");
  assert.equal(old.prepare("SELECT MAX(version) AS v FROM state_history").get().v, 4); old.close();
  const t = new SqliteBucket(file, null);
  assert.equal(t.stateAt(4).toString(), doc);
  await t.put("bench.json", JSON.stringify(bigState(78)));
  assert.equal(t.versions()[0].version, 5); assert.equal(t.stateAt(4).toString(), doc, "the older release's version was converted, not lost");
  assert.equal(t.historyStats().fullCopies, 0); t.close();
});
