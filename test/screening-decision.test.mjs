// The screener's safety decision in the focus dialog: guided steps, the four minimum criteria, and the old controls kept for the keys.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { MANAGER, makeEnv } from "./helpers.mjs";

async function decisionCtx() {
  const { get } = await makeEnv();
  const html = await (await get(MANAGER, "/")).text(), script = html.split("<script>")[1].split("</script>")[0];
  const esc = script.slice(script.indexOf("const esc ="), script.indexOf("const paths ="));
  const ui = script.slice(script.indexOf("const FC_CRIT="), script.indexOf("// Redraw after a step"));
  const ctx = vm.createContext({});
  vm.runInContext(esc + "const fcState={list:[],i:0};const reasonsFor=()=>['No safety','Animal study'];const reasonLabel=(c,r)=>r;" + ui +
    ";this.draw=(a,art,sg)=>fcDecisionHtml(a,art,sg,'Animal study');this.st=()=>fcState;", ctx);
  return { ctx, script };
}
const art = { caseFacts: { minimum: { patient: true, reporter: true, drug: true, event: false } } };

test("a safety suggestion opens step 2 with the criteria read from the article", async () => {
  const { ctx } = await decisionCtx();
  const h = ctx.draw({ id: "a1", molecules: ["sevelamer"], tag: { ser: "serious" } }, art, { value: "potential_icsr" });
  assert.match(h, /safety information for sevelamer/);
  assert.match(h, /Is it one reportable case\?/);
  assert.match(h, /3 of 4/);
  assert.match(h, /data-fccrit="patient" checked/);
  assert.doesNotMatch(h, /data-fccrit="event" checked/);
  assert.match(h, /Only 3 of 4 criteria ticked/);
  assert.match(h, /Serious/);
  // The reject reason stays in the page, hidden, so R still works with a reason.
  assert.match(h, /<div hidden>.*id="fcreason"/s);
  assert.match(h, /value="Animal study" selected/);
  assert.match(h, /id="fcnote"/);
  for (const v of ["potential_icsr", "aggregate_safety", "full_text_needed"]) assert.match(h, new RegExp('data-fcact="' + v + '"'));
});

test("all four criteria highlight Potential ICSR; a reject suggestion opens the reasons", async () => {
  const { ctx } = await decisionCtx();
  ctx.st().crit = { a2: { patient: true, reporter: true, drug: true, event: true, read: true } };
  const h = ctx.draw({ id: "a2", molecules: ["x"] }, art, { value: "aggregate_safety" });
  assert.match(h, /class="sdcard on" data-fcact="potential_icsr"/);
  assert.match(h, /All four criteria are there/);
  const r = ctx.draw({ id: "a3", molecules: ["x"] }, art, { value: "excluded" });
  assert.doesNotMatch(r, /Is it one reportable case/);
  assert.match(r, /Why reject\?/);
  assert.doesNotMatch(r, /<div hidden>/);
  assert.match(r, /data-fcact="excluded"/);
});

test("no suggestion and no case facts: nothing is chosen and nothing is ticked", async () => {
  const { ctx } = await decisionCtx();
  const h = ctx.draw({ id: "a4", molecules: [] }, {}, null);
  assert.doesNotMatch(h, /sdcard on/);
  assert.doesNotMatch(h, /Is it one reportable case/);
  ctx.st().step = "safety";
  const s = ctx.draw({ id: "a4", molecules: [] }, {}, null);
  assert.match(s, /0 of 4/);
  assert.match(s, /Nothing was read from the article yet/);
  assert.match(s, /this molecule/);
});

test("the dialog wires the steps, the ticks and the section chips", async () => {
  const { script } = await decisionCtx();
  assert.match(script, /closest\("\[data-fcact\],\[data-fcmove\],\[data-fcclose\],\[data-fcstep\],\[data-fccrit\],\[data-fcjump\],\[data-fcfetch\]"\)/);
  assert.match(script, /fcDecisionHtml\(a,art,sg,reason\)/);
});
