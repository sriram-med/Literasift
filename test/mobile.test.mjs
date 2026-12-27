// Phone layout for assignments and screening (flag mobile_work). The taps themselves are checked in a real browser before each release.
import test from "node:test";
import assert from "node:assert/strict";
import { MANAGER, makeEnv } from "./helpers.mjs";
import { MOBILE_SCRIPT, MOBILE_CSS } from "../worker/modules/mobile-client.js";

const page = async t => (await t.get(MANAGER, "/")).text();
test("the phone script is self-contained and part of the page", async () => {
  assert.doesNotThrow(() => new Function(MOBILE_SCRIPT));
  const h = await page(await makeEnv());
  assert.ok(h.includes(MOBILE_SCRIPT)); assert.ok(h.includes(MOBILE_CSS)); assert.match(h, /viewport-fit=cover/);
});
test("every phone style is limited to the phone layout, so other screens cannot change", () => {
  const css = MOBILE_CSS.replace(/@keyframes mwup\{.*?\}\}/, "").replace(/@media\([^)]*\)\{(.*?\})\}/, "$1");
  for (const rule of css.split("}")) { const sel = rule.split("{")[0].trim(); if (!sel) continue;
    // Commas inside :is(...) and :not(...) do not separate selectors.
    let depth = 0, cur = ""; const list = []; for (const c of sel) { if (c === "(") depth++; if (c === ")") depth--; if (c === "," && !depth) { list.push(cur); cur = ""; } else cur += c; } list.push(cur);
    for (const s of list) assert.ok(s.trim().startsWith("html[data-mw]") || /^#mw[a-z]+$/.test(s.trim()), "not limited: " + s); }
});
test("on by default; a manager can switch it off", async () => {
  const t = await makeEnv(), flags = async () => (await (await t.get(MANAGER, "/api/state")).json()).config.flags;
  assert.equal((await flags()).mobile_work, true); assert.equal((await flags()).one_lifecycle, true);
  assert.equal((await t.call(MANAGER, "/api/feature-flags", { id:"mobile_work", on:false })).status, 200);
  assert.equal((await flags()).mobile_work, false);
});
test("side menu styles apply to the side menu only, so the decision panel is visible on phones", async () => {
  const css = (await page(await makeEnv())).split("<style>")[1].split("</style>")[0];
  assert.doesNotMatch(css, /(^|[},{\n ])aside(?=[ {,:])/, "a bare aside selector would also style the decision panel");
  assert.match(css, /\.shell>aside,\.shell\.collapsed>aside\{position:fixed/);
});
