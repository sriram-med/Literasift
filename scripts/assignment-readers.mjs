// 5.0 Phase 2d step 2c: every place in the page that reads the full assignment list (data.assignments), with the function it sits in.
// Run: node scripts/assignment-readers.mjs [--md]. Used by docs/5.0/ASSIGNMENT-READERS.md and test/v5-assignment-readers.test.mjs.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export function assignmentReaders() {
  const out = [];
  const scan = (file, text, from = 0) => {
    const lines = text.split("\n");
    let fn = "(top level)";
    lines.forEach((line, i) => {
      if (i < from) return;
      const m = /^\s*(?:async\s+)?function\s+([A-Za-z0-9_$]+)|^\s*(?:const|let)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z0-9_$]+)\s*=>/.exec(line);
      if (m) fn = m[1] || m[2];
      const n = (line.match(/data\.assignments/g) || []).length;
      if (n) out.push({ file, line:i + 1, fn, count:n });
    });
  };
  const index = readFileSync(join(root, "worker/index.js"), "utf8");
  const start = index.split("\n").findIndex(l => l.startsWith("const html = `"));
  scan("worker/index.js", index, start);
  for (const f of readdirSync(join(root, "worker/modules")).filter(f => /-client\.js$/.test(f)).sort()) scan("worker/modules/" + f, readFileSync(join(root, "worker/modules", f), "utf8"));
  return out;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const rows = assignmentReaders(), byFn = new Map();
  for (const r of rows) { const k = r.file + " " + r.fn; byFn.set(k, (byFn.get(k) || 0) + r.count); }
  console.log("Total reads:", rows.reduce((s, r) => s + r.count, 0), "in", byFn.size, "functions");
  for (const [k, n] of [...byFn].sort((x, y) => y[1] - x[1])) console.log(String(n).padStart(3), k);
}
