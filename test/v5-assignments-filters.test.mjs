import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, makeEnv } from "./helpers.mjs";
import { MOBILE_CSS } from "../worker/modules/mobile-client.js";

test("All Assignments shows work filters up front, one Client filter, clinical filters under More filters, and an in-page panel on phones", async () => {
  const h = await (await (await makeEnv()).get(MANAGER, "/")).text(), qv = h.slice(h.indexOf("function queueView("), h.indexOf("const Q_TTO="));
  for (const k of ['sel("molecule","Molecule"', 'sel("assignee","Assigned to"', 'sel("due","Due"']) assert.ok(qv.includes(k), k);
  const more = qv.slice(qv.indexOf("const more="), qv.indexOf("const rset="));
  assert.ok(!/"Client"/.test(more), "More filters has no Client filter, the main row has the only one");
  assert.match(qv, /\+workSel\+'<details class="menu qmore">/, "the clinical selects are no longer in the main row");
  assert.match(qv, /moreAll=more\+\(clinSel\?/);
  assert.match(MOBILE_CSS, /details\.qmore>\.menubox\{position:static!important/);
});
