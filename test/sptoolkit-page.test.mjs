// The Search toolkit screen: the tile is there, and the page code that draws a tool and its result escapes what the server sends.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { MANAGER, makeEnv } from "./helpers.mjs";

async function pageScript() {
  const { get } = await makeEnv();
  const html = await (await get(MANAGER, "/")).text();
  return html.split("<script>")[1].split("</script>")[0];
}

test("Search & Pull has a Search toolkit tile and loads the toolkit after drawing it", async () => {
  const script = await pageScript();
  assert.match(script, /\["tools","Search toolkit",/);
  assert.match(script, /sp==="tools"\)body=panel\("Search toolkit",'<div id="sptkbox">/);
  assert.match(script, /\$\("sptkbox"\)\)loadToolkit\(\)/);
});

test("the toolkit draws fields from the tool list and escapes results", async () => {
  const script = await pageScript();
  const esc = script.slice(script.indexOf("const esc ="), script.indexOf("const paths ="));
  const tk = script.slice(script.indexOf("let tkState="), script.indexOf("function spDateSync(){"));
  const ctx = vm.createContext({});
  vm.runInContext(esc + "const badge=(t,c)=>'<span class=\"badge '+c+'\">'+esc(t)+'</span>';const table=(h,r,e)=>r.length?'<table>'+h.join('|')+r.map(x=>'<tr>'+x.join('|')+'</tr>').join('')+'</table>':e;" + tk + ";this.tkState=tkState;", ctx);
  const list = { groups:{ check:"Check a query", build:"Build" }, features:90, watches:[{ id:"c1|Metformin", label:"Acme · Metformin" }], clients:[{ id:"none", label:"No client" }],
    tools:[{ id:"check", group:"check", label:"Check a query", help:"Finds <mistakes>", live:false, features:["a", "b"], fields:[{ name:"query", label:"PubMed query", type:"textarea" }] },
      { id:"pt", group:"build", label:"Publication types", help:"h", live:true, features:["x"], fields:[{ name:"types", label:"Types", type:"multi", options:{ Letter:"Letter" } }, { name:"watch", label:"Molecule", type:"watch" }, { name:"bare", label:"Bare", type:"check", value:true }] }] };
  vm.runInContext("tkState.inputs.check={query:'aspirin\"><b>'};", ctx);
  const html = vm.runInContext("tkToolHtml", ctx)(list);
  assert.match(html, /Finds &lt;mistakes&gt;/);
  assert.match(html, /<textarea id="tkf-query" data-tkf="query" rows="4">aspirin&quot;&gt;&lt;b&gt;<\/textarea>/);
  assert.match(html, /2 features in this tool/);
  vm.runInContext("tkState.tool='pt';", ctx);
  const html2 = vm.runInContext("tkToolHtml", ctx)(list);
  assert.match(html2, /asks PubMed/);
  assert.match(html2, /data-tkm="types" value="Letter"/);
  assert.match(html2, /<option value="c1\|Metformin">Acme · Metformin<\/option>/);
  assert.match(html2, /type="checkbox" id="tkf-bare" data-tkf="bare" checked/, "a check field shows its default");
  vm.runInContext("tkState.out={summary:'1 error <x>',verdict:'error',query:'a</textarea>',table:{headers:['H<'],rows:[['<img>',2]]},link:'https://evil.example/',file:{name:'a.csv',type:'text/csv',content:'x'}};", ctx);
  const out = vm.runInContext("tkOutHtml()", ctx);
  assert.match(out, /badge red/);
  assert.match(out, /1 error &lt;x&gt;/);
  assert.match(out, /a&lt;\/textarea&gt;<\/textarea>/);
  assert.match(out, /H&lt;/);
  assert.match(out, /&lt;img&gt;/);
  assert.doesNotMatch(out, /evil\.example/, "only PubMed links are shown");
  assert.match(out, /data-tkfile="1">Download a\.csv/);
  vm.runInContext("tkState.out={error:'PubMed did not answer'};", ctx);
  assert.match(vm.runInContext("tkOutHtml()", ctx), /role="alert">PubMed did not answer/);
});

test("the toolkit's CSV quotes cells and keeps spreadsheet formulas from running", async () => {
  const script = await pageScript();
  const tk = script.slice(script.indexOf("let tkState="), script.indexOf("function spDateSync(){"));
  const ctx = vm.createContext({});
  vm.runInContext("const esc=x=>String(x);" + tk, ctx);
  const csv = vm.runInContext("tkCsv", ctx)({ headers:["A", "B"], rows:[["x,y", "=1+1"], ["line\nbreak", 3], ['say "hi"', "-2"], ["+x", "@y"]] });
  assert.equal(csv, 'A,B\r\n"x,y","\'=1+1"\r\n"line\nbreak",3\r\n"say ""hi""",-2\r\n"\'+x","\'@y"');
});
