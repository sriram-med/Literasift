import test from "node:test";
import assert from "node:assert/strict";
import { makeEnv, MANAGER, SCREENER } from "./helpers.mjs";
// Synthetic registry entries. 0378-5955 and 2049-3630 are valid ISSNs (check digits correct); 1234-5678 is not.
const registry = () => ({ format:"literasift-local-sources/0.1", sources:[
  { id:"IN-TESTPLAT", label:"Test regional index", kind:"local-platform", active:true, country:"IN", url:"https://index.example.org/home", pull:{ method:"oai-pmh", endpoint:"https://index.example.org/oai" }, medline:"mixed" },
  { id:"IN-TESTJ", label:"Test Journal of Pharmacology", kind:"local-journal", country:"India", publisher:"Test Press", issn_print:"0378-5955", issn_online:"2049-3630", url:"https://journal.example.org", pull:{ method:"crossref-issn", value:"2049-3630" }, medline:"not-claimed", note:"Synthetic." } ] });

test("a manager imports a local-source registry: sources are saved switched off, audited and shown in Settings", async () => {
  const t = await makeEnv();
  const r = await t.call(MANAGER, "/api/local-sources-import", { data:registry() });
  assert.equal(r.status, 200); assert.equal(r.body.added, 2); assert.equal(r.body.updated, 0);
  const st = await t.state(), saved = st.settings.localSources;
  assert.equal(saved.length, 2);
  assert.ok(saved.every(x => x.active === false), "every imported source starts off, even when the file says active");
  const j = saved.find(x => x.id === "IN-TESTJ");
  assert.equal(j.country, "India"); assert.equal(j.issn_online, "2049-3630"); assert.deepEqual(j.pull, { method:"crossref-issn", value:"2049-3630" }); assert.equal(j.importedBy, MANAGER);
  assert.equal(saved.find(x => x.id === "IN-TESTPLAT").pull.value, "https://index.example.org/oai", "an OAI endpoint is kept as the pull value");
  const mine = await (await t.get(MANAGER, "/api/state")).json();
  assert.equal(mine.config.localSources.length, 2, "managers see the saved sources");
  const theirs = await (await t.get(SCREENER, "/api/state")).json();
  assert.deepEqual(theirs.config.localSources, [], "other roles do not");
});

test("only managers can import local sources", async () => {
  const t = await makeEnv();
  const r = await t.call(SCREENER, "/api/local-sources-import", { data:registry() });
  assert.equal(r.status, 403);
  assert.equal((await t.state()).settings.localSources, undefined);
});

test("bad rows are skipped with a reason and good rows still import; nothing valid means an error", async () => {
  const t = await makeEnv(), reg = registry();
  reg.sources.push({ id:"IN-BAD", label:"Bad ISSN", country:"IN", issn_online:"1234-5678", medline:"unknown" },
    { id:"IN-TESTJ", label:"Duplicate id", country:"IN" },
    { id:"XX-NOWHERE", label:"Unknown country", country:"Atlantis" },
    { id:"IN-HTTP", label:"Plain http", country:"IN", url:"http://journal.example.org" },
    { id:"IN-METHOD", label:"Unknown method", country:"IN", pull:{ method:"scrape" } });
  const r = await t.call(MANAGER, "/api/local-sources-import", { data:reg });
  assert.equal(r.status, 200); assert.equal(r.body.added, 2);
  assert.equal(r.body.errors.length, 5);
  assert.match(r.body.errors.join(" | "), /1234-5678 is not a valid ISSN/);
  assert.match(r.body.errors.join(" | "), /the id is used twice/);
  assert.match(r.body.errors.join(" | "), /unknown country "Atlantis"/);
  assert.match(r.body.errors.join(" | "), /url must start with https/);
  assert.match(r.body.errors.join(" | "), /unknown pull method "scrape"/);
  const none = await t.call(MANAGER, "/api/local-sources-import", { text:"not a registry" });
  assert.equal(none.status, 400); assert.match(none.body.error, /JSON .*or as CSV/);
});

test("CSV with a header row imports the same as JSON", async () => {
  const t = await makeEnv();
  const csv = ["id,label,kind,active,country,publisher,issn_print,issn_online,medline,pull_method,pull_value,url,note",
    'IN-TESTJ,"Test Journal of Pharmacology, Clinical",local-journal,true,IN,Test Press,0378-5955,2049-3630,not-claimed,crossref-issn,2049-3630,https://journal.example.org,"Has a ""quoted"" note."'].join("\n");
  const r = await t.call(MANAGER, "/api/local-sources-import", { text:csv });
  assert.equal(r.status, 200); assert.equal(r.body.added, 1);
  const j = (await t.state()).settings.localSources[0];
  assert.equal(j.label, "Test Journal of Pharmacology, Clinical"); assert.equal(j.note, 'Has a "quoted" note.'); assert.equal(j.active, false);
});

test("a dry run previews without saving, and re-importing updates by id and keeps a source's on or off state", async () => {
  const t = await makeEnv();
  const dry = await t.call(MANAGER, "/api/local-sources-import", { data:registry(), dryRun:true });
  assert.equal(dry.body.dryRun, true); assert.equal(dry.body.added, 2);
  assert.equal((await t.state()).settings.localSources, undefined, "a dry run saves nothing");
  await t.call(MANAGER, "/api/local-sources-import", { data:registry() });
  // a source a manager has turned on stays on when the registry is imported again
  const raw = await t.state(); raw.settings.localSources.find(x => x.id === "IN-TESTJ").active = true;
  await t.BUCKET.put("bench.json", JSON.stringify(raw));
  const reg = registry(); reg.sources[1].label = "Renamed journal";
  const again = await t.call(MANAGER, "/api/local-sources-import", { data:reg });
  assert.equal(again.body.added, 0); assert.equal(again.body.updated, 2);
  const saved = (await t.state()).settings.localSources;
  assert.equal(saved.length, 2);
  assert.equal(saved.find(x => x.id === "IN-TESTJ").label, "Renamed journal");
  assert.equal(saved.find(x => x.id === "IN-TESTJ").active, true);
  assert.equal(saved.find(x => x.id === "IN-TESTPLAT").active, false);
});
