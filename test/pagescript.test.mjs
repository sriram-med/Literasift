// The whole UI is one script inside a template literal, so a stray quote or backslash only shows up in a browser. This catches it in CI.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { MANAGER, makeEnv } from "./helpers.mjs";
import worker from "../worker/index.js";

test("the page script parses", async () => {
  const { env } = await makeEnv();
  const html = await (await worker.fetch(new Request("http://localhost/", { headers: { "oai-authenticated-user-email": MANAGER } }), env)).text();
  const script = html.split("<script>")[1].split("</script>")[0];
  assert.ok(script.length > 50000);
  assert.doesNotThrow(() => new vm.Script(script, { filename: "page.js" }));
});

test("the off-canvas menu scrim is hidden by default, so the desktop grid is not pushed out of place", async () => {
  const { env } = await makeEnv();
  const html = await (await worker.fetch(new Request("http://localhost/", { headers: { "oai-authenticated-user-email": MANAGER } }), env)).text();
  assert.match(html, /\n\.navscrim\{display:none\}\n\.shell\{display:grid/, "a global rule hides the scrim outside the phone media query");
});

test("infographics expose exact counts, handle empty values, and keep Planner navigation", async () => {
  const { get } = await makeEnv();
  const html = await (await get(MANAGER, "/")).text();
  const script = html.split("<script>")[1].split("</script>")[0];
  const esc = script.slice(script.indexOf("const esc ="), script.indexOf("const paths ="));
  const visuals = script.slice(script.indexOf("const infoCount"), script.indexOf('document.addEventListener("click",async e=>{\n  const button=e.target.closest("[data-info-copy]")'));
  const ctx = vm.createContext({});
  vm.runInContext(esc + visuals, ctx);
  const chart = vm.runInContext('infographic("<Overview>", [["Ready", 8, "green"], ["Waiting", 2, "amber"], ["Empty", -1], ["Missing", undefined]])', ctx);
  assert.match(chart, /aria-label="&lt;Overview&gt;"/);
  assert.match(chart, /data-info-copy/);
  assert.match(chart, /Ready<\/span><b class="info-value">8<\/b>/);
  assert.match(chart, /width:25%/);
  assert.doesNotMatch(chart, /NaN|width:-/);
  const days = vm.runInContext('workloadInfographic([{date:"2026-12-02", count:2, late:1}])', ctx);
  assert.match(days, /data-plday="2026-12-02" aria-label="2026-12-02, 3 items, 1 overdue"/);
  assert.match(vm.runInContext("workloadInfographic([])", ctx), /No working days/);
});
