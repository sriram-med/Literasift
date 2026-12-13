// LiteraSift 4.0 Stable: the organisation layer (recorded, checked, never enforced silently), client onboarding and tenant configuration,
// platform checks in the go-live check, the acceptance framework and the CI workflow. Synthetic data only.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { MANAGER, SCREENER, SCREENER2, makeEnv } from "./helpers.mjs";
import { validateOrg, validatePlatform, saveOrg, removeOrg, boundaryReport, onboarding, tenantConfig, emptyRegistry } from "../worker/modules/org.js";
import { platformChecks, STATE_LIMITS } from "../worker/modules/intel/platform.js";
import { runAcceptance } from "../scripts/acceptance.mjs";

const QC = "quinn@example.org";
const base = () => ({
  profiles:[{ email:MANAGER, role:"manager", active:true }, { email:SCREENER, role:"reviewer", roles:["screener"], active:true }, { email:SCREENER2, role:"reviewer", roles:["screener"], active:true }, { email:QC, role:"reviewer", roles:["qc"], active:true }],
  memberships:[{ email:SCREENER, role:"screener", portfolio:"Acme" }, { email:SCREENER2, role:"screener", portfolio:"Beta" }, { email:QC, role:"qc", portfolio:"Acme" }],
  clients:[{ id:"c1", name:"Acme" }, { id:"c2", name:"Beta" }],
  watches:[{ molecule:"zincoxin", client:"c1", query:"zincoxin[tiab]" }, { molecule:"ferrix", client:"c2", query:"" }],
  rsi:[{ id:"r1", product:"zincoxin", market:"EU", version:"3" }],
  assignments:[{ id:"a1", pmid:"1", portfolio:"Acme", client:"c1", reviewer:SCREENER, status:"Pending" }, { id:"a2", pmid:"2", portfolio:"Beta", client:"c2", reviewer:SCREENER2, status:"Pending" }],
  cases:[{ id:"k1", number:"C-1", portfolio:"Acme", assignee:SCREENER }, { id:"k2", number:"C-2", portfolio:"Beta", assignee:SCREENER2 }],
  allocTeams:[{ de:SCREENER, qc:QC, mr:"" }],
});

test("organisations: validation, save and remove, and no change without a registry", () => {
  const s = base();
  assert.match(validateOrg({ name:"" }, s).error, /name/);
  assert.match(validateOrg({ name:"X", clients:["zz"] }, s).error, /Unknown client/);
  assert.match(validateOrg({ name:"X", people:["not-an-email"] }, s).error, /email/);
  const { org } = validateOrg({ name:"Acme Pharma", clients:["c1", "c1"], people:[SCREENER.toUpperCase(), QC] }, s);
  assert.deepEqual(org, { id:"acme-pharma", name:"Acme Pharma", clients:["c1"], people:[SCREENER, QC] });
  let reg = saveOrg(emptyRegistry(), org); reg = saveOrg(reg, { ...org, name:"Acme Pharma Ltd" });
  assert.equal(reg.organisations.length, 1, "saving the same id replaces it"); assert.equal(removeOrg(reg, "acme-pharma").organisations.length, 0);
  assert.match(validatePlatform(["x"]).error, /email/); assert.deepEqual(validatePlatform([MANAGER, MANAGER]).platform, [MANAGER]);
  const none = boundaryReport(s, emptyRegistry());
  assert.equal(none.organisations, 0); assert.deepEqual(none.checks, []); assert.match(none.note, /as before/);
});

test("organisation boundaries: every crossing is reported with examples, nothing is changed", () => {
  const s = base(), copy = JSON.stringify(s);
  const reg = { organisations:[{ id:"a", name:"A", clients:["c1"], people:[SCREENER, QC, SCREENER2] }, { id:"b", name:"B", clients:["c2", "c1"], people:[SCREENER2] }], platform:[MANAGER] };
  const r = boundaryReport(s, reg), kind = k => r.checks.find(c => c.kind === k);
  assert.equal(kind("client_in_two").severity, "fail");
  assert.equal(kind("person_in_two").severity, "warn"); assert.deepEqual(kind("person_in_two").examples, [SCREENER2]);
  assert.equal(r.isolated, false);
  assert.equal(JSON.stringify(s), copy, "the report changes nothing");
  // A clean split: client Beta's screener only in B, Acme's people only in A. Managers not named as platform managers are still reported.
  const clean = boundaryReport(s, { organisations:[{ id:"a", name:"A", clients:["c1"], people:[SCREENER, QC] }, { id:"b", name:"B", clients:["c2"], people:[SCREENER2] }], platform:[] });
  assert.deepEqual(clean.checks.map(c => c.kind), ["person_without_org", "manager_sees_all"]);
  assert.equal(clean.isolated, false, "a manager who sees every organisation means isolation is not complete");
  const withPlatform = boundaryReport(s, { organisations:clean.checks.length ? [{ id:"a", name:"A", clients:["c1"], people:[SCREENER, QC] }, { id:"b", name:"B", clients:["c2"], people:[SCREENER2] }] : [], platform:[MANAGER] });
  assert.deepEqual(withPlatform.checks, []); assert.equal(withPlatform.isolated, true);
  // Work and roles routed across the boundary.
  const leak = base(); leak.assignments[1].reviewer = SCREENER; leak.cases[1].assignee = SCREENER; leak.memberships.push({ email:SCREENER, role:"screener", portfolio:"Beta" }, { email:QC, role:"qc", portfolio:"*" }); leak.allocTeams = [{ de:SCREENER, qc:SCREENER2 }];
  const lr = boundaryReport(leak, { organisations:[{ id:"a", name:"A", clients:["c1"], people:[SCREENER, QC] }, { id:"b", name:"B", clients:["c2"], people:[SCREENER2] }], platform:[MANAGER] });
  const kinds = Object.fromEntries(lr.checks.map(c => [c.kind, c]));
  assert.deepEqual(kinds.work_outside_org.examples, ["PMID 2 to " + SCREENER]);
  assert.deepEqual(kinds.case_outside_org.examples, ["case C-2 to " + SCREENER]);
  assert.ok(kinds.role_outside_org.examples[0].includes("Beta"));
  assert.ok(kinds.role_every_client.examples[0].startsWith(QC));
  assert.equal(kinds.team_across_orgs.severity, "fail");
});

test("client onboarding and tenant configuration: what is missing and where it is set", () => {
  const s = base();
  const acme = onboarding(s, "c1"), beta = onboarding(s, "c2");
  assert.equal(acme.ready, false, "no medical reviewer yet");
  assert.equal(acme.lines[0].status, "fail"); assert.equal(acme.lines[0].label, "Medical reviewers");
  assert.equal(acme.lines.find(l => l.label === "Reference safety information").status, "ok");
  const bq = beta.lines.find(l => l.label === "Search strategy"), br = beta.lines.find(l => l.label === "Reference safety information");
  assert.equal(bq.status, "warn"); assert.match(bq.fix, /ferrix/); assert.equal(br.status, "warn");
  assert.equal(beta.lines.find(l => l.label === "QC reviewers").status, "fail");
  s.memberships.push({ email:QC, role:"medical_reviewer", portfolio:"*" });
  assert.equal(onboarding(s, "c1").ready, true);
  assert.equal(onboarding(s, "zz"), null);
  const cfg = tenantConfig(s, "c1", { flags:[{ id:"intel_agents", on:false }] });
  assert.deepEqual(cfg.molecules, [{ molecule:"zincoxin", search:"saved search", queryVersion:null }]);
  assert.deepEqual(cfg.referenceDocuments, [{ product:"zincoxin", market:"EU", version:"3", effectiveDate:"" }]);
  assert.ok(cfg.roles.some(r => r.email === QC && r.scope === "every client"));
  assert.equal(tenantConfig(s, "zz"), null);
});

test("platform checks: secrets by length only, document size, host, rehearsal, agents, organisations, client setup", () => {
  const s = base(), now = Date.parse("2026-12-13T10:00:00Z");
  const lines = platformChecks({ env:{ RUN_TOKEN:"short", AUDIT_ANCHOR_KEY:"" }, state:s, stateBytes:STATE_LIMITS.warnBytes + 1, host:{ node:"v22.1.0", diskFreeBytes:1e9, memFreeBytes:1e9, memTotalBytes:4e9, store:"file" },
    jobs:[{ status:"failed", updatedAt:"2026-12-13T08:00:00Z" }, { status:"failed", updatedAt:"2026-12-10T08:00:00Z" }], registry:{ organisations:[{ id:"a", name:"A", clients:["c1", "c2"], people:[SCREENER, SCREENER2, QC] }], platform:[MANAGER] }, rehearsal:null, now });
  const L = label => lines.find(l => l.label === label);
  assert.equal(L("Service token").status, "fail"); assert.equal(L("Service token").detail, "5 characters");
  assert.ok(!JSON.stringify(lines).includes("short"), "a secret's value is never shown");
  assert.equal(L("Audit anchor key").status, "warn");
  assert.equal(L("Size of the main data document").status, "warn");
  assert.equal(L("Free disk space").status, "warn"); assert.equal(L("Node.js version").status, "ok"); assert.equal(L("Data store").status, "warn");
  assert.equal(L("Full restore rehearsal").status, "warn");
  assert.equal(L("Agent jobs in the last day").detail, "1 failed");
  assert.equal(L("Organisation boundaries").status, "ok");
  assert.ok(L("Client setup: Acme") && L("Client setup: Beta"));
  const good = platformChecks({ env:{ RUN_TOKEN:"x".repeat(40), AUDIT_ANCHOR_KEY:"k".repeat(40) }, state:{ clients:[] }, stateBytes:1024, host:{ node:"v22.1.0", diskFreeBytes:5e10, memFreeBytes:2e9, memTotalBytes:4e9, store:"sqlite" }, jobs:[], rehearsal:{ ok:true, at:"2026-12-01T00:00:00Z" }, now });
  assert.deepEqual([...new Set(good.map(l => l.status))], ["ok"]);
  assert.equal(platformChecks({ state:{}, stateBytes:STATE_LIMITS.failBytes }).find(l => l.area === "Capacity").status, "fail");
});

test("organisation routes: managers only; once platform managers are named, only they change organisations; nothing in the main document moves", async () => {
  const t = await makeEnv(base());
  for (const p of ["/api/v4/orgs", "/api/v4/onboarding", "/api/v4/tenant?client=c1"]) assert.equal((await t.get(SCREENER, p)).status, 403);
  const before = await (await t.BUCKET.get("bench.json")).text();
  assert.equal((await t.call(MANAGER, "/api/v4/orgs", { org:{ name:"A", clients:["zz"] } })).status, 400);
  const saved = await t.call(MANAGER, "/api/v4/orgs", { org:{ name:"Acme Pharma", clients:["c1"], people:[SCREENER, QC] } });
  assert.equal(saved.status, 200); assert.equal(saved.body.registry.organisations.length, 1);
  assert.equal((await t.call(MANAGER, "/api/v4/orgs", { action:"platform", people:["other@example.org"] })).status, 400, "you cannot lock yourself out");
  assert.equal((await t.call(MANAGER, "/api/v4/orgs", { action:"platform", people:[MANAGER] })).status, 200);
  const s0 = await t.state(); s0.profiles.push({ email:"boss2@example.org", role:"manager", active:true }); await t.BUCKET.put("bench.json", JSON.stringify(s0));
  assert.equal((await t.call("boss2@example.org", "/api/v4/orgs", { action:"remove", id:"acme-pharma" })).status, 403);
  assert.equal((await t.call(MANAGER, "/api/v4/orgs", { action:"remove", id:"nope" })).status, 404);
  const got = await (await t.get(MANAGER, "/api/v4/orgs")).json();
  assert.deepEqual(got.registry.platform, [MANAGER]); assert.equal(got.clients.length, 2);
  assert.ok(got.boundary.checks.some(c => c.kind === "client_without_org"));
  const after = JSON.parse(await (await t.BUCKET.get("bench.json")).text()); delete after.profiles; const b = JSON.parse(before); delete b.profiles;
  assert.deepEqual(after, b, "organisations live outside the main document");
  assert.equal((await t.get(MANAGER, "/api/v4/onboarding?client=zz")).status, 404);
  assert.equal((await (await t.get(MANAGER, "/api/v4/onboarding")).json()).clients.length, 2);
  const cfg = await (await t.get(MANAGER, "/api/v4/tenant?client=c1")).json();
  assert.ok(cfg.flags.some(f => f.id === "intel_agents"));
});

test("go-live check carries the platform lines and still sorts failures first", async () => {
  const t = await makeEnv(base(), { HOST_INFO:async () => ({ node:"v22.0.0", diskFreeBytes:4e10, memFreeBytes:2e9, memTotalBytes:4e9, store:"sqlite" }) });
  const r = await t.call(MANAGER, "/api/golive-check", {});
  assert.equal(r.status, 200);
  const labels = r.body.checks.map(c => c.label);
  for (const l of ["Service token", "Size of the main data document", "Free disk space", "Full restore rehearsal", "Agent jobs in the last day", "Client setup: Acme"]) assert.ok(labels.includes(l), l);
  const order = { fail:0, warn:1, ok:2 }, st = r.body.checks.map(c => order[c.status]);
  assert.deepEqual(st, [...st].sort((a, b) => a - b));
  assert.equal((await t.call(SCREENER, "/api/golive-check", {})).status, 403);
});

test("acceptance framework: every criterion passes on the current build", async () => {
  const report = await runAcceptance();
  assert.equal(report.results.length, 10);
  for (const r of report.results) assert.equal(r.pass, true, r.id + ": " + r.detail);
});

test("CI runs the tests, build, validation and acceptance on pull requests, with read-only permissions", async () => {
  const yml = await readFile(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
  for (const step of ["npm test", "npm run build", "npm run validate", "npm run acceptance"]) assert.ok(yml.includes("run: " + step), step);
  assert.match(yml, /pull_request:/); assert.match(yml, /contents: read/);
  assert.doesNotMatch(yml, /secrets\./, "CI uses no secrets");
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.scripts.acceptance, "node scripts/acceptance.mjs");
});

test("main document text cache: a change written elsewhere is always seen, and turning it off changes nothing", async () => {
  for (const flag of [undefined, "off"]) {
    const t = await makeEnv({ ...base(), cases:[], settings:{ pullWeek:"off" } }, flag ? { STATE_TEXT_CACHE:flag } : {});
    const names = async () => (await (await t.get(MANAGER, "/api/state")).json()).clients.map(c => c.name).sort();
    assert.deepEqual(await names(), ["Acme", "Beta"]);
    const s = await t.state(); s.clients.push({ id:"c3", name:"Gamma" }); await t.BUCKET.put("bench.json", JSON.stringify(s));
    assert.deepEqual(await names(), ["Acme", "Beta", "Gamma"], "a write by another process or a restore is read at once");
    const r = await t.call(MANAGER, "/api/clients", { action:"rename", id:"c3", name:"Delta" });
    const after = await t.state();
    assert.ok(r.status < 500);
    assert.deepEqual((await names()), after.clients.map(c => c.name).sort(), "what is served is what is stored");
  }
});
