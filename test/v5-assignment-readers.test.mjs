import test from "node:test";
import assert from "node:assert/strict";
import { assignmentReaders } from "../scripts/assignment-readers.mjs";

// 5.0 Phase 2d step 2c: the page reads the full assignment list in fewer and fewer places, until /api/state can leave it out.
// New code reads /api/assignments instead. When a reader is moved, lower MAX to the new count (docs/5.0/ASSIGNMENT-READERS.md).
const MAX = 43;
test("no new reader of the full assignment list in the page", () => {
  const rows = assignmentReaders(), n = rows.reduce((s, r) => s + r.count, 0);
  assert.ok(n > 0, "the scan found the page script");
  assert.ok(n <= MAX, "data.assignments is read " + n + " times (at most " + MAX + "). Use /api/assignments instead: " + rows.map(r => r.file + ":" + r.line).slice(-5).join(", "));
});
