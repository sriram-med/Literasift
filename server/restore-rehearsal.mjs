// Restore rehearsal (P2, operational readiness). Restores a backup into a separate, temporary folder, never over the live database:
//   1. the newest backup in <data>/backups (or the file given) is checked against its .sha256 and copied to a new temporary folder;
//   2. the file store (where the evidence files, the only data kept outside the database, live) is copied beside it, unless it is larger than
//      the copy limit, in which case it is read in place, read-only, and the report says so;
//   3. the restored copy is opened as a store of its own and checked by the worker's restoreChecks: the state reads, evidence files match their
//      SHA-256, signed records match what was signed, issued client packs match their hash, unfinished pull jobs can be resumed;
//   4. (P3) one pull job is actually resumed in the copy by the scheduler's resume code (worker.rehearseJobResume);
//   5. the temporary folder is removed (after the resumed job ends, when it outlasts the time limit). The live data is only read.
import { mkdtempSync, rmSync, readdirSync, statSync, cpSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { SqliteBucket, restoreBackup } from "./sqlitestore.mjs";

const COPY_LIMIT = Number(process.env.REHEARSAL_COPY_LIMIT_BYTES || 2 * 1024 ** 3);

function dirBytes(dir) {
  if (!existsSync(dir)) return 0;
  let n = 0; for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); n += e.isDirectory() ? dirBytes(p) : statSync(p).size; }
  return n;
}
export function newestBackup(dataDir) {
  const dir = join(dataDir, "backups"); if (!existsSync(dir)) return "";
  const f = readdirSync(dir).filter(n => n.endsWith(".db")).map(n => ({ n, t: statSync(join(dir, n)).mtimeMs })).sort((a, b) => b.t - a.t)[0];
  return f ? join(dir, f.n) : "";
}

export async function rehearseRestore({ dataDir, backupFile = "", worker, keep = false, resume = true, resumeLimitMs = Number(process.env.REHEARSAL_RESUME_LIMIT_MS || 40000) }) {
  const started = Date.now(), at = new Date().toISOString(), file = backupFile || newestBackup(dataDir);
  if (!file) return { ok: false, at, backup: "", checks: [{ label: "Backup", ok: false, detail: "No backup found in " + join(dataDir, "backups") }] };
  const work = mkdtempSync(join(tmpdir(), "literasift-rehearsal-")), checks = [];
  let bucket = null, pending = null;
  try {
    const db = join(work, "state.db");
    restoreBackup(file, db);   // checks the .sha256 first; throws when the backup does not match it
    checks.push({ label: "Backup", ok: true, detail: "Checksum verified and restored into an isolated folder" });
    const liveFiles = join(dataDir, "objects"), bytes = dirBytes(liveFiles);
    let filesDir = liveFiles, copied = false;
    if (bytes <= COPY_LIMIT) { if (bytes) cpSync(liveFiles, join(work, "objects"), { recursive: true }); filesDir = join(work, "objects"); copied = true; }
    checks.push({ label: "Evidence copy", ok: true, detail: copied ? Math.round(bytes / 1024) + " KB of evidence files copied into the isolated folder" : "The evidence files are larger than the copy limit, so they were read in place, read-only" });
    bucket = new SqliteBucket(db, filesDir);
    const integrity = bucket.check();
    checks.push({ label: "Database integrity", ok: integrity.ok, detail: integrity.objects + " objects, " + integrity.versions + " state versions" });
    const r = await worker.restoreChecks(bucket);
    checks.push(...r.checks);
    if (resume && typeof worker.rehearseJobResume === "function") { const jr = await worker.rehearseJobResume(bucket, { limitMs: resumeLimitMs }); checks.push(jr.check); pending = jr.pending; }
  } catch (e) {
    checks.push({ label: "Restore", ok: false, detail: String(e.message || e).slice(0, 300) });
  } finally {
    const cleanup = () => { try { bucket?.close(); } catch { /* already closed */ } if (!keep) rmSync(work, { recursive: true, force: true }); };
    // A resumed job still running keeps the copy until it ends (at most 30 minutes more), so it never writes into a removed folder.
    if (pending) { const cap = new Promise(r => setTimeout(r, 30 * 60000).unref?.()); Promise.race([pending, cap]).then(cleanup, cleanup); } else cleanup();
  }
  return { ok: checks.every(c => c.ok), at, backup: file.split("/").pop(), seconds: Math.round((Date.now() - started) / 100) / 10, isolatedFolderRemoved: keep ? false : pending ? "after the resumed job ends" : true, checks };
}
