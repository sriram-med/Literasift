// Transactional operational store for the Node host: SQLite (node:sqlite, write-ahead log) for state, audit chain, reference data and job records;
// article files (keys under evidence/) stay in the file-backed object store, the counterpart of the R2 bucket. Same get/put/delete interface as FileBucket,
// so worker/index.js is unchanged. Every write of the state document is also kept in a version history, so the state can be rolled back to an earlier version.
//
// Version history (enterprise E3). A version no longer stores a full copy of the state document. The document is split into its top-level collections
// (runs, assignments, articles, settings, ...); each collection's JSON text is stored once, under its SHA-256 (state_blobs), and a version is a manifest
// of [collection, hash] pairs in document order (state_versions). A write that changes only the settings stores one small blob, not the whole document.
// The document is rebuilt byte for byte from its manifest; a document that cannot be rebuilt exactly is stored whole (raw), so nothing depends on the split.
// Versions written by earlier releases (full copies in state_history) stay readable and are converted a few at a time on each write, each one checked
// byte for byte before its full copy is removed. expandHistory() reverses the conversion, for going back to an earlier release.
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync, copyFileSync, renameSync, unlinkSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { FileBucket } from "./storage.mjs";

const STATE_KEY = "bench.json", KEEP_VERSIONS = 2000, GC_EVERY = 50, CONVERT_PER_WRITE = 5;
const sha = data => createHash("sha256").update(data).digest("hex");
const isFileKey = key => String(key).startsWith("evidence/");

export class SqliteBucket {
  constructor(dbPath, filesDir, { keepVersions = KEEP_VERSIONS, gcEvery = GC_EVERY } = {}) {
    this.keep = keepVersions; this.gcEvery = gcEvery;
    mkdirSync(dirname(dbPath), { recursive: true });
    this.path = dbPath;
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 10000;
      CREATE TABLE IF NOT EXISTS objects (key TEXT PRIMARY KEY, etag TEXT NOT NULL, size INTEGER NOT NULL, content_type TEXT, data BLOB NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS state_history (version INTEGER PRIMARY KEY AUTOINCREMENT, etag TEXT NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL, at TEXT NOT NULL, note TEXT);
      CREATE TABLE IF NOT EXISTS meta (name TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE IF NOT EXISTS state_blobs (hash TEXT PRIMARY KEY, data BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS state_versions (version INTEGER PRIMARY KEY, etag TEXT NOT NULL, size INTEGER NOT NULL, at TEXT NOT NULL, note TEXT, raw INTEGER NOT NULL DEFAULT 0, parts TEXT NOT NULL, changed TEXT NOT NULL DEFAULT '[]');
      INSERT INTO meta (name, value) VALUES ('history_format', '2') ON CONFLICT(name) DO UPDATE SET value = excluded.value;`);
    this.files = filesDir ? new FileBucket(filesDir) : null;
  }
  close() { this.db.close(); }
  #row(key) { return this.db.prepare("SELECT key, etag, size, content_type, data FROM objects WHERE key = ?").get(key); }
  async get(key) {
    if (isFileKey(key) && this.files) return this.files.get(key);
    const row = this.#row(String(key));
    if (!row) return null;
    const data = Buffer.from(row.data), type = row.content_type;
    return { key, etag: row.etag, size: row.size, httpMetadata: type ? { contentType: type } : {},
      get body() { return Readable.toWeb(Readable.from([data])); },
      json: async () => JSON.parse(data.toString("utf8")), text: async () => data.toString("utf8"),
      arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
      writeHttpMetadata(headers) { if (type) headers.set("Content-Type", type); } };
  }
  // Metadata only (R2's head()): the version tag and size without copying the data.
  async head(key) {
    if (isFileKey(key) && this.files) return this.files.head ? this.files.head(key) : this.files.get(key);
    const row = this.db.prepare("SELECT key, etag, size, content_type FROM objects WHERE key = ?").get(String(key));
    return row ? { key, etag: row.etag, size: row.size, httpMetadata: row.content_type ? { contentType: row.content_type } : {} } : null;
  }
  async put(key, value, options = {}) {
    if (isFileKey(key) && this.files) return this.files.put(key, value, options);
    const data = typeof value === "string" ? Buffer.from(value) : Buffer.from(await new Response(value).arrayBuffer());
    const db = this.db, cond = options.onlyIf;
    db.exec("BEGIN IMMEDIATE");
    try {
      // Only the audit log needs the bytes already stored; for everything else the version tag is enough (reading the whole state back on each save was slow).
      const current = String(key).startsWith("audit2/") ? this.#row(String(key)) : this.db.prepare("SELECT etag FROM objects WHERE key = ?").get(String(key));
      if (cond?.etagMatches && current?.etag !== cond.etagMatches) { db.exec("ROLLBACK"); return null; }
      if (cond?.etagDoesNotMatch === "*" && current) { db.exec("ROLLBACK"); return null; }
      if (cond?.etagDoesNotMatch && cond.etagDoesNotMatch !== "*" && current?.etag === cond.etagDoesNotMatch) { db.exec("ROLLBACK"); return null; }
      // The audit log may only grow by appending and its head may only move forward, whatever the application code does.
      if (current && key.startsWith("audit2/") && key.endsWith(".ndjson")) {
        const old = Buffer.from(current.data);
        if (data.length < old.length || !data.subarray(0, old.length).equals(old)) throw new Error("audit log is append-only");
      }
      if (current && key === "audit2/head.json" && !(JSON.parse(data.toString()).sequence >= JSON.parse(Buffer.from(current.data).toString()).sequence)) throw new Error("audit head cannot move backwards");
      const etag = sha(data).slice(0, 32), at = new Date().toISOString();
      db.prepare("INSERT INTO objects (key, etag, size, content_type, data, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET etag = excluded.etag, size = excluded.size, content_type = excluded.content_type, data = excluded.data, updated_at = excluded.updated_at")
        .run(String(key), etag, data.length, options.httpMetadata?.contentType || null, data, at);
      if (key === STATE_KEY) {
        this.#addVersion(data, { etag, at, note: options.note || null, split: this.#given(value, options.parts) });
        this.#convertLegacy(CONVERT_PER_WRITE);
      }
      db.exec("COMMIT");
      return { key, etag };
    } catch (error) { try { db.exec("ROLLBACK"); } catch { /* already rolled back */ } throw error; }
  }
  // Removes one object. The audit log, the state document and reference data can never be deleted this way.
  async delete(key) {
    if (isFileKey(key) && this.files) return this.files.delete(key);
    if (/^(audit2?\/|bench\.json$|ime\/|users)/.test(String(key))) throw new Error("This object cannot be deleted.");
    this.db.prepare("DELETE FROM objects WHERE key = ?").run(String(key));
  }
  async list(prefix = "") { return this.db.prepare("SELECT key, etag, size FROM objects WHERE key LIKE ? ORDER BY key").all(prefix.replace(/[%_]/g, "\\$&") + "%").map(r => ({ key: r.key, etag: r.etag, size: r.size })); }
  // ---- Version history ----
  #maxVersion() { return Math.max(this.db.prepare("SELECT COALESCE(MAX(version), 0) AS v FROM state_versions").get().v, this.db.prepare("SELECT COALESCE(MAX(version), 0) AS v FROM state_history").get().v); }
  #manifest(version) { const r = this.db.prepare("SELECT raw, parts FROM state_versions WHERE version = ?").get(version); return r ? { raw: Boolean(r.raw), parts: JSON.parse(r.parts) } : null; }
  #blob(hash) { const r = this.db.prepare("SELECT data FROM state_blobs WHERE hash = ?").get(hash); if (!r) throw new Error("State history is missing a stored part (" + hash.slice(0, 12) + ")."); return Buffer.from(r.data).toString("utf8"); }
  #build(m) { return Buffer.from(m.raw ? this.#blob(m.parts[0][1]) : "{" + m.parts.map(([k, h]) => JSON.stringify(k) + ":" + this.#blob(h)).join(",") + "}"); }
  // The parts a writer hands over with the document are used only when they rebuild exactly that document; otherwise it is split here as before.
  #given(value, parts) { return Array.isArray(parts) && typeof value === "string" && joinState(parts) === value ? parts : null; }
  // Most parts do not change between two saves. Their text is compared with the last one seen, and only a changed part is hashed again.
  #hashOf(k, text) { const last = this.lastParts ||= new Map(), was = last.get(k); if (was && was.text === text) return was.hash; const hash = sha(text); last.set(k, { text, hash }); return hash; }
  // Stores one version as a manifest. Runs inside the caller's transaction. Returns the version number.
  #addVersion(data, { etag, at, note, version = null, previous = undefined, split: given = null }) {
    const db = this.db, split = given || splitState(data), parts = split || [["", data.toString("utf8")]], manifest = [];
    // The previous version, for the list of what changed: the newest manifest, or else the newest full copy from an earlier release.
    const prev = previous !== undefined ? previous : (() => {
      const r = db.prepare("SELECT version FROM state_versions ORDER BY version DESC LIMIT 1").get(), l = db.prepare("SELECT version, data FROM state_history ORDER BY version DESC LIMIT 1").get();
      if (l && (!r || l.version > r.version)) { const sp = splitState(Buffer.from(l.data)); return sp ? { raw: false, legacy: true, parts: sp.map(([k, t]) => [k, sha(t)]) } : { raw: true, legacy: true, parts: [] }; }
      return r ? this.#manifest(r.version) : null; })();
    const known = new Map((prev && !prev.raw ? prev.parts : []).map(([k, h]) => [k, h]));
    // A part unchanged since the previous manifest is already stored (that manifest references it); every other part is offered to the content-addressed table.
    const insert = db.prepare("INSERT OR IGNORE INTO state_blobs (hash, data) VALUES (?, ?)"), stored = prev && !prev.legacy ? known : new Map();
    for (const [k, text] of parts) { const h = this.#hashOf(k, text); if (stored.get(k) !== h) insert.run(h, Buffer.from(text)); manifest.push([k, h]); }
    const changed = !split || !prev || prev.raw ? (split ? manifest.map(([k]) => k) : ["(whole document)"])
      : [...new Set([...manifest.filter(([k, h]) => known.get(k) !== h).map(([k]) => k), ...[...known.keys()].filter(k => !manifest.some(([n]) => n === k))])];
    const v = version ?? this.#maxVersion() + 1;
    db.prepare("INSERT INTO state_versions (version, etag, size, at, note, raw, parts, changed) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(v, etag, data.length, at, note, split ? 0 : 1, JSON.stringify(manifest), JSON.stringify(changed));
    if (version === null) {
      // Keep the counter of the older full-copy table ahead too, so a release before E3 (after an automatic rollback) cannot reuse this number.
      if (!db.prepare("UPDATE sqlite_sequence SET seq = MAX(seq, ?) WHERE name = 'state_history'").run(v).changes) db.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES ('state_history', ?)").run(v);
      db.prepare("DELETE FROM state_versions WHERE version <= ?").run(v - this.keep);
      db.prepare("DELETE FROM state_history WHERE version <= ?").run(v - this.keep);
      if (v % this.gcEvery === 0) this.#gc();
    }
    return v;
  }
  #gc() { this.db.exec("DELETE FROM state_blobs WHERE hash NOT IN (SELECT json_extract(j.value, '$[1]') FROM state_versions v, json_each(v.parts) j)"); }
  // Converts the oldest full copies written by earlier releases into manifests, checking each rebuild byte for byte. Runs inside the caller's transaction.
  #convertLegacy(limit) {
    const db = this.db, rows = db.prepare("SELECT version, etag, size, data, at, note FROM state_history ORDER BY version LIMIT ?").all(limit);
    let n = 0;
    for (const row of rows) {
      const data = Buffer.from(row.data);
      if (!this.#manifest(row.version)) {
        const before = db.prepare("SELECT version FROM state_versions WHERE version < ? ORDER BY version DESC LIMIT 1").get(row.version);
        this.#addVersion(data, { etag: row.etag, at: row.at, note: row.note, version: row.version, previous: before ? this.#manifest(before.version) : null });
        if (!this.#build(this.#manifest(row.version)).equals(data)) throw new Error("State history conversion check failed at version " + row.version + ".");
      } else if (!this.#build(this.#manifest(row.version)).equals(data)) continue; // the same number holds different data: keep the full copy, never lose it
      db.prepare("DELETE FROM state_history WHERE version = ?").run(row.version); n++;
    }
    return n;
  }
  // The whole document as it was at a version (either history format).
  stateAt(version) {
    const m = this.#manifest(Number(version)); if (m) return this.#build(m);
    const row = this.db.prepare("SELECT data FROM state_history WHERE version = ?").get(Number(version));
    return row ? Buffer.from(row.data) : null;
  }
  versions(limit = 100) {
    const a = this.db.prepare("SELECT version, etag, size, at, note, changed FROM state_versions ORDER BY version DESC LIMIT ?").all(limit).map(r => ({ ...r, changed: JSON.parse(r.changed) }));
    const b = this.db.prepare("SELECT version, etag, size, at, note FROM state_history ORDER BY version DESC LIMIT ?").all(limit).map(r => ({ ...r, changed: null }));
    return [...a, ...b].sort((x, y) => y.version - x.version).slice(0, limit);
  }
  // Counts for the Backups panel: cheap (no integrity check), so it can be shown on every visit.
  historyStats() {
    const n = sql => this.db.prepare(sql).get().n;
    return { manifests: n("SELECT COUNT(*) AS n FROM state_versions"), fullCopies: n("SELECT COUNT(*) AS n FROM state_history"), parts: n("SELECT COUNT(*) AS n FROM state_blobs"),
      bytes: n("SELECT (SELECT COALESCE(SUM(LENGTH(data)), 0) FROM state_history) + (SELECT COALESCE(SUM(LENGTH(data)), 0) FROM state_blobs) AS n"), keep: this.keep };
  }
  // Which top-level collections differ between two versions, with the size of each side: a quick answer to "what did this change touch?".
  diff(from, to) {
    const parts = v => { const doc = this.stateAt(v); if (!doc) throw new Error("No such state version: " + v + "."); const split = splitState(doc); return new Map((split || [["(whole document)", doc.toString("utf8")]]).map(([k, t]) => [k, { hash: sha(t), bytes: Buffer.byteLength(t) }])); };
    const a = parts(from), b = parts(to), names = [...new Set([...a.keys(), ...b.keys()])];
    return { from: Number(from), to: Number(to), changed: names.filter(k => a.get(k)?.hash !== b.get(k)?.hash).map(k => ({ part: k, before: a.get(k)?.bytes ?? null, after: b.get(k)?.bytes ?? null })) };
  }
  // Converts every remaining full copy now (the same work each write does a little of). Returns how many were converted and the history size before and after.
  compactHistory() {
    const size = () => this.db.prepare("SELECT (SELECT COALESCE(SUM(LENGTH(data)), 0) FROM state_history) + (SELECT COALESCE(SUM(LENGTH(data)), 0) FROM state_blobs) AS n").get().n;
    const before = size(); let converted = 0;
    this.db.exec("BEGIN IMMEDIATE");
    try { converted = this.#convertLegacy(1e9); this.#gc(); this.db.exec("COMMIT"); } catch (error) { try { this.db.exec("ROLLBACK"); } catch { /* already rolled back */ } throw error; }
    return { converted, bytesBefore: before, bytesAfter: size() };
  }
  // Reverses the conversion: every version is written back as a full copy, the format earlier releases read. Run it before going back to such a release.
  expandHistory() {
    const rows = this.db.prepare("SELECT version, etag, size, at, note FROM state_versions ORDER BY version").all();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const ins = this.db.prepare("INSERT OR REPLACE INTO state_history (version, etag, size, data, at, note) VALUES (?, ?, ?, ?, ?, ?)");
      for (const r of rows) ins.run(r.version, r.etag, r.size, this.#build(this.#manifest(r.version)), r.at, r.note);
      this.db.exec("DELETE FROM state_versions; DELETE FROM state_blobs; INSERT INTO meta (name, value) VALUES ('history_format', '1') ON CONFLICT(name) DO UPDATE SET value = excluded.value;");
      this.db.exec("COMMIT");
    } catch (error) { try { this.db.exec("ROLLBACK"); } catch { /* already rolled back */ } throw error; }
    return { expanded: rows.length };
  }
  // Rolls the state document back to an earlier version. The rollback is itself a new version, so nothing is lost and it can be undone.
  async rollbackState(version, note = "rollback") {
    const data = this.stateAt(version);
    if (!data) throw new Error("No such state version.");
    return this.put(STATE_KEY, data, { httpMetadata: { contentType: "application/json" }, note: note + " to version " + version });
  }
  // Consistent online backup (VACUUM INTO) with a checksum next to it.
  backup(destination) {
    mkdirSync(dirname(destination), { recursive: true });
    if (existsSync(destination)) unlinkSync(destination);
    this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    this.db.prepare("VACUUM INTO ?").run(destination);
    const digest = sha(readFileSync(destination));
    writeFileSync(destination + ".sha256", digest + "\n");
    return { destination, sha256: digest, bytes: statSync(destination).size };
  }
  // Integrity check used by backups, migrations and the nightly job.
  check() {
    const quick = this.db.prepare("PRAGMA integrity_check").get();
    const n = sql => this.db.prepare(sql).get().n;
    return { ok: Object.values(quick)[0] === "ok", objects: n("SELECT COUNT(*) AS n FROM objects"),
      versions: n("SELECT COUNT(*) AS n FROM state_versions") + n("SELECT COUNT(*) AS n FROM state_history"),
      history: this.historyStats() };
  }
}

export const joinState = parts => "{" + parts.map(([k, t]) => JSON.stringify(k) + ":" + t).join(",") + "}";
// Splits a state document into [name, JSON text] per top-level key, only when the parts rebuild the exact same bytes (compact JSON.stringify output).
export function splitState(data) {
  const text = Buffer.isBuffer(data) ? data.toString("utf8") : String(data);
  let obj; try { obj = JSON.parse(text); } catch { return null; }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  const parts = Object.keys(obj).map(k => [k, JSON.stringify(obj[k])]);
  return joinState(parts) === text ? parts : null;
}

// Restores a backup file over a database path after checking its checksum. The previous database is kept beside it, so a restore can be undone.
export function restoreBackup(backupFile, dbPath) {
  const expected = existsSync(backupFile + ".sha256") ? readFileSync(backupFile + ".sha256", "utf8").trim() : "";
  if (expected && sha(readFileSync(backupFile)) !== expected) throw new Error("The backup does not match its checksum.");
  for (const suffix of ["-wal", "-shm"]) if (existsSync(dbPath + suffix)) unlinkSync(dbPath + suffix);
  if (existsSync(dbPath)) renameSync(dbPath, dbPath + ".before-restore-" + Date.now());
  copyFileSync(backupFile, dbPath);
  return { restored: dbPath };
}

// Copies every non-file object of a file-backed store (state, audit chain, reference data) into SQLite. The file store is left untouched, so going back is a configuration change.
export async function migrateFileStore(filesDir, dbPath, { dryRun = false } = {}) {
  const source = new FileBucket(filesDir), found = [], report = { migrated: 0, skippedFiles: 0, bytes: 0, errors: [] };
  const names = existsSync(filesDir) ? readdirSync(filesDir).filter(n => n.endsWith(".meta")) : [];
  for (const meta of names) {
    let info; try { info = JSON.parse(readFileSync(join(filesDir, meta), "utf8")); } catch { report.errors.push("unreadable " + meta); continue; }
    if (!info.key) continue;
    if (isFileKey(info.key)) { report.skippedFiles++; continue; }
    found.push(info);
  }
  if (dryRun) return { ...report, wouldMigrate: found.length, keys: found.map(i => i.key) };
  const target = new SqliteBucket(dbPath, null);
  // Audit month files are written before the head so the append-only guard sees a consistent chain.
  for (const info of found.sort((a, b) => a.key.localeCompare(b.key))) {
    const object = await source.get(info.key), bytes = Buffer.from(await object.arrayBuffer());
    const existing = await target.get(info.key);
    if (existing && existing.etag === sha(bytes).slice(0, 32)) { report.migrated++; continue; }
    await target.put(info.key, bytes, { httpMetadata: info.httpMetadata || {}, note: "migrated from the file store" });
    report.migrated++; report.bytes += bytes.length;
  }
  // Verify every object byte for byte before the migration is called done.
  for (const info of found) {
    const a = Buffer.from(await (await source.get(info.key)).arrayBuffer()), b = Buffer.from(await (await target.get(info.key)).arrayBuffer());
    if (!a.equals(b)) report.errors.push("mismatch in " + info.key);
  }
  const integrity = target.check(); target.close();
  return { ...report, integrity, ok: report.errors.length === 0 && integrity.ok };
}

// The reverse of the migration: writes the SQLite objects back as a file store (used to roll back to the file store with the newest data).
export async function exportToFileStore(dbPath, filesDir) {
  const from = new SqliteBucket(dbPath, null), to = new FileBucket(filesDir), keys = await from.list(""), written = [];
  for (const { key } of keys) {
    const object = await from.get(key), bytes = Buffer.from(await object.arrayBuffer()), current = await to.get(key);
    if (key.startsWith("audit2/") && current) { const old = Buffer.from(await current.arrayBuffer()); if (bytes.length < old.length) continue; }
    await to.put(key, bytes, { httpMetadata: object.httpMetadata }); written.push(key);
  }
  from.close();
  return { written: written.length };
}
