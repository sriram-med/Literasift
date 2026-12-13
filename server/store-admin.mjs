#!/usr/bin/env node
// Administration of the transactional store. Usage: node server/store-admin.mjs <command> [arguments]
//   migrate [--dry-run]     copy state, audit chain and reference data from the file store into SQLite (files stay where they are), then verify
//   check                   integrity check and counts
//   backup [file]           consistent backup with checksum (default: <data>/backups/state-<date>.db)
//   restore <file>          restore a backup (the current database is kept beside it)
//   versions                list the saved versions of the state document
//   rollback <version>      write an earlier state version back as the newest one
//   export-files            write the SQLite objects back to the file store (to return to the file store with current data)
//   diff <from> <to>        which top-level collections differ between two state versions
//   compact-history         convert every remaining full-copy version to the compact format now (writes also do this a few at a time)
//   expand-history          write every version back as a full copy (run before going back to a release older than E3)
//   rehearse-restore [file] restore the newest backup (or the file) into an isolated temporary folder and check it; the live data is only read
//   v3-check                read-only: does every record read cleanly through the 3.0 contract (counts, failures, workflow consistency)
import { join } from "node:path";
import { SqliteBucket, migrateFileStore, restoreBackup, exportToFileStore } from "./sqlitestore.mjs";
import { v3Check } from "../worker/modules/v3-check.js";
import { rehearseRestore } from "./restore-rehearsal.mjs";

const dataDir = process.env.DATA_DIR || "/var/lib/literasift", dbPath = join(dataDir, "state.db"), filesDir = join(dataDir, "objects");
const [command, arg] = process.argv.slice(2);
const print = value => console.log(JSON.stringify(value, null, 2));
try {
  if (command === "migrate") print(await migrateFileStore(filesDir, dbPath, { dryRun: process.argv.includes("--dry-run") }));
  else if (command === "check") { const s = new SqliteBucket(dbPath, filesDir); print(s.check()); s.close(); }
  else if (command === "backup") { const s = new SqliteBucket(dbPath, filesDir); print(s.backup(arg || join(dataDir, "backups", "state-" + new Date().toISOString().slice(0, 10) + ".db"))); s.close(); }
  else if (command === "restore") { if (!arg) throw new Error("Give the backup file."); print(restoreBackup(arg, dbPath)); }
  else if (command === "versions") { const s = new SqliteBucket(dbPath, filesDir); print(s.versions()); s.close(); }
  else if (command === "rollback") { const s = new SqliteBucket(dbPath, filesDir); print(await s.rollbackState(arg)); s.close(); }
  else if (command === "diff") { const s = new SqliteBucket(dbPath, filesDir); print(s.diff(arg, process.argv[4])); s.close(); }
  else if (command === "compact-history") { const s = new SqliteBucket(dbPath, filesDir); print(s.compactHistory()); s.close(); }
  else if (command === "expand-history") { const s = new SqliteBucket(dbPath, filesDir); print(s.expandHistory()); s.close(); }
  else if (command === "export-files") print(await exportToFileStore(dbPath, filesDir));
  else if (command === "rehearse-restore") { const worker = (await import("../worker/index.js")).default; const r = await rehearseRestore({ dataDir, backupFile:arg || "", worker }); print(r); process.exitCode = r.ok ? 0 : 1; }
  else if (command === "v3-check") { const s = new SqliteBucket(dbPath, filesDir); const o = await s.get("bench.json"); s.close(); if (!o) throw new Error("No state document in " + dbPath); const r = v3Check(JSON.parse(await o.text())); print(r); process.exitCode = r.ok ? 0 : 1; }
  else { console.error("Unknown command. See the comment at the top of this file."); process.exit(2); }
} catch (error) { console.error("Error: " + error.message); process.exit(1); }
