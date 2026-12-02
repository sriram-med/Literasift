// AI cost and quality benchmark for reviewed literature cases. Synthetic articles only: no real patient, author or product report.
// Runs the same six case types twice through the real scheduler path (screening, Synchrony preparation, draft automation, review):
// once with AI off (rules and dictionaries only) and once with today's AI workflow, then a simulated reviewer confirms each case
// against the answer key and approves it. Reports tokens by task, calls, reuse, retries, proposals and their outcomes, supported-field
// accuracy, missed cases and a reviewer-action count (a proxy for reviewer time until timed pilot data exists).
//
// Provider: by default a deterministic simulated model answers from the prompt (counts are measured from what LiteraSift sends, at
// about 4 characters per token; output tokens are the simulated reply). With --live and OPENAI_API_KEY set, the real API is used.
//   node bench/ai-benchmark.mjs            simulated provider, writes docs/AI-BENCHMARK.md
//   node bench/ai-benchmark.mjs --live     real provider (costs tokens; synthetic text only)
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import worker from "../worker/index.js";
import { FileBucket } from "../server/storage.mjs";

const MANAGER = "lead@example.org", SCREENER = "de@example.org";
const filler = () => [
  { title:"Methods", text:"We reviewed the medical records, laboratory results and medication charts. Renal function was estimated with the CKD-EPI equation. Data were collected by two investigators and checked against the source documents." },
  { title:"Discussion", text:"Acyclovir and its prodrug valacyclovir are cleared by the kidney, and crystal nephropathy has been described at high doses and with dehydration. Neurotoxicity is more frequent in renal impairment. Clinicians should adjust the dose to renal function and maintain hydration." },
  { title:"Discussion", text:"The mechanism is thought to involve precipitation of the drug in the renal tubules and a direct toxic effect on tubular cells. Earlier series reported that most patients recover after the drug is stopped and fluids are given. Haemodialysis removes the drug efficiently in severe cases." },
  { title:"Conflicts of interest", text:"The authors declare no conflicts of interest. The study received no specific funding." },
  { title:"Acknowledgements", text:"We thank the nursing staff of the medical ward for their help with data collection and the pharmacy department for the medication records." },
  { title:"References", text:"1. Smith A, Jones B. Renal effects of antiviral drugs. Synthetic J Med. 2020;1:1-10. 2. Brown C. Crystal nephropathy. Synthetic Kidney Rev. 2019;2:11-20. 3. Green D. Neurotoxicity of antivirals. Synthetic Neurol. 2018;3:21-30. 4. White E. Dosing in renal failure. Synthetic Pharm. 2021;4:31-40." }
];
// The answer key: what a careful reviewer would record. "case" is the number of individual case reports the article supports.
export const CASES = [
  { key:"single", label:"Straightforward single patient", pmid:"990001", cases:1, disposition:"potential_icsr", fullText:true,
    title:"Acute kidney injury after high-dose aciclovir: a case report",
    abstract:"A 62-year-old woman developed acute kidney injury after aciclovir for herpes zoster. She recovered after the drug was stopped.",
    report:"A 62-year-old woman received aciclovir 800 mg five times daily for herpes zoster. On day 3 she developed acute kidney injury. Aciclovir was stopped and she recovered within one week.",
    gold:[{ event:"acute kidney injury", age:"62", sex:"female", dose:"800 mg", frequency:"five times daily", indication:"herpes zoster", outcome:"recovered" }] },
  { key:"multiple", label:"Multiple patients", pmid:"990002", cases:2, disposition:"potential_icsr", fullText:true,
    title:"Two cases of neurotoxicity with valaciclovir",
    abstract:"We describe two patients who developed neurotoxicity during valaciclovir treatment.",
    report:"Patient 1 was a 71-year-old man who received valaciclovir 1 g three times daily for herpes zoster. He developed confusion on day 2. Patient 2 was a 58-year-old woman who received valaciclovir 1 g three times daily for herpes labialis. She developed hallucinations on day 3. Both recovered after the drug was stopped.",
    gold:[{ event:"confusion", age:"71", sex:"male", dose:"1 g", frequency:"three times daily", indication:"herpes zoster", outcome:"recovered" }, { event:"hallucinations", age:"58", sex:"female", dose:"1 g", frequency:"three times daily", indication:"herpes labialis", outcome:"recovered" }] },
  { key:"unclear", label:"Unclear evidence (no identifiable patient)", pmid:"990003", cases:0, disposition:"excluded", fullText:true,
    title:"Tolerability of aciclovir in an outpatient cohort",
    abstract:"Some patients in the cohort reported headache while receiving aciclovir; individual details were not available.",
    report:"Several patients receiving aciclovir in our outpatient cohort reported headache. Individual patient details, doses and timing were not recorded, and no case was described.",
    gold:[] },
  { key:"followup", label:"Follow-up report", pmid:"990004", cases:1, disposition:"potential_icsr", fullText:true,
    title:"Long-term renal outcome after aciclovir-associated kidney injury: follow-up of a reported case",
    abstract:"Follow-up of a 62-year-old woman with acute kidney injury after aciclovir.",
    report:"We previously reported a 62-year-old woman who received aciclovir 800 mg five times daily for herpes zoster and developed acute kidney injury on day 3. At six weeks her renal function had returned to normal.",
    gold:[{ event:"acute kidney injury", age:"62", sex:"female", dose:"800 mg", frequency:"five times daily", indication:"herpes zoster" }] },
  { key:"no_full_text", label:"Missing full text (abstract only)", pmid:"990005", cases:1, disposition:"potential_icsr", fullText:false,
    title:"Valaciclovir encephalopathy in a man with chronic kidney disease",
    abstract:"A 45-year-old man with chronic kidney disease received valaciclovir 1 g three times daily for herpes zoster. He developed encephalopathy on day 2 and recovered after haemodialysis.",
    gold:[{ event:"encephalopathy", age:"45", sex:"male", dose:"1 g", frequency:"three times daily", indication:"herpes zoster", outcome:"recovered" }] },
  { key:"animal", label:"Animal report (excluded)", pmid:"990006", cases:0, disposition:"excluded", fullText:true,
    title:"Aciclovir nephrotoxicity in rats",
    abstract:"Rats received aciclovir 50 mg/kg and developed nephrotoxicity.",
    report:"Male Wistar rats received aciclovir 50 mg/kg intraperitoneally for 7 days. Treated rats developed nephrotoxicity with tubular crystals. No human subjects were studied.",
    gold:[] }
];

const tok = s => Math.ceil(String(s || "").length / 4);
// A deterministic stand-in for the model: answers only from the text it was sent, the way a careful extractor would.
function simulatedReply(system, user) {
  const age = t => /(\d{1,3})-year-old/.exec(t)?.[1], dose = t => /(\d+(?:\.\d+)?\s?(?:mg|g))\b(?!\/kg)/.exec(t)?.[1];
  const freq = t => /\b((?:once|twice|three times|four times|five times) daily|daily)\b/.exec(t)?.[1], indication = t => /\bfor (herpes [a-z]+)\b/.exec(t)?.[1], outcome = t => /\b(recovered|resolved)\b/.exec(t)?.[1];
  const answer = (id, t) => id === "p.age" ? age(t) : /^r\d+\.dose$/.test(id) ? dose(t) : /^r\d+\.frequency$/.test(id) ? freq(t) : /^r\d+\.indication$/.test(id) ? indication(t) : /^e\d+\.outcome$/.test(id) ? outcome(t) : null;
  if (/^Screen pharmacovigilance/.test(system)) {
    const input = JSON.parse(user), findings = [];
    for (const r of input.rows || []) { const m = /developed ([a-z ]+?)(?: on| after| during| with|\.|,)/i.exec(r.text); if (m && !/rats?\b/i.test(r.text)) findings.push({ id:r.id, type:"reaction", term:m[1].trim(), quote:r.text.slice(0, 300), patient:r.patient || "" }); }
    return { assessment:findings.length ? "signal" : "no_signal", findings };
  }
  if (/^Extract only explicitly stated values/.test(system)) {
    const input = JSON.parse(user), fields = [];
    for (const f of input.fields || []) for (const l of input.lines || []) {
      const v = answer(f.id, l.text);
      if (v && l.text.includes(v)) { fields.push({ id:f.id, value:v, unit:l.id }); break; }
    }
    return { fields };
  }
  if (/^Fill case-report fields/.test(system)) {
    const lines = user.split("\nFields:\n")[0].replace(/^Sentences:\n/, "").split("\n"), ids = (user.split("\nFields:\n")[1] || "").split("\n").map(l => l.split(" ")[0]), f = [];
    for (const id of ids) lines.forEach((l, i) => { const v = answer(id, l); if (v && !f.some(x => x.i === id)) f.push({ i:id, v, s:i + 1 }); });
    return { f };
  }
  if (/^You check a case report/.test(system)) return { x:[] };
  return {};
}
function simulatedProvider() {
  return async (url, init) => {
    if (!String(url).startsWith("https://api.openai.com/")) return new Response("{}", { status:404 });
    const body = JSON.parse(init.body), system = body.messages[0].content, user = body.messages[1].content, reply = JSON.stringify(simulatedReply(system, user));
    const prompt = tok(system) + tok(user) + 8, completion = tok(reply);
    return Response.json({ choices:[{ message:{ content:reply } }], usage:{ prompt_tokens:prompt, completion_tokens:completion, total_tokens:prompt + completion, prompt_tokens_details:{ cached_tokens:0 } } });
  };
}

async function makeRun(ai) {
  const dir = await mkdtemp(join(tmpdir(), "ls-bench-")), BUCKET = new FileBucket(dir + "/objects");
  const articles = {}, assignments = [];
  for (const c of CASES) {
    articles[c.pmid] = { id:c.pmid, title:c.title, abstract:c.abstract, authors:["Rao A", "Mehta S"], authorDetails:[{ name:"Rao A", affiliations:["Synthetic General Hospital, Pune, India"], email:"author@example.org", corresponding:true }],
      pubTypes:[c.key === "animal" || c.key === "unclear" ? "Journal Article" : "Case Reports"], journal:"Synthetic Journal of Medicine", pubDate:"2026-11-01",
      ...(c.fullText ? { fullTextKey:"evidence/" + c.pmid + "/source.xml", fullTextLicense:"cc-by", evidence:{ fulltext:{ sha256:"s" + c.pmid, license:"cc-by" }, parsed:{ key:"evidence/" + c.pmid + "/parsed.json" } } } : {}) };
    assignments.push({ id:"a-" + c.key, pmid:c.pmid, portfolio:"Antivirals", molecules:["aciclovir", "valaciclovir"], reviewer:SCREENER, status:"Pending" });
  }
  const state = { profiles:[{ email:MANAGER, name:"Lead", role:"manager", active:true }, { email:SCREENER, name:"Screener", role:"reviewer", active:true, capacity:99 }], watches:[], runs:[], articles, assignments,
    settings:{ qcPotentialIcsr:false, countDefault:"publication", syncMode:"active", syncActivePortfolios:["Antivirals"], automation:{ auto:true, ai }, ...(ai ? { syncAiPortfolios:["Antivirals"], ai:{ enabled:true, monthlyTokens:2000000, perCaseTokens:0 } } : {}) } };
  await BUCKET.put("bench.json", JSON.stringify(state));
  for (const c of CASES) if (c.fullText) await BUCKET.put("evidence/" + c.pmid + "/parsed.json", JSON.stringify({
    sections:[{ path:"Case presentation", title:"Case presentation", paragraphs:[c.report] }, ...filler().map(f => ({ path:f.title, title:f.title, paragraphs:[f.text] }))],
    authors:[{ name:"Rao A", affiliations:["Synthetic General Hospital, Pune, India"], email:"author@example.org", corresponding:true }], correspondenceEmails:["author@example.org"], correspondence:["Rao A"], tables:[], figures:[] }));
  const env = { BUCKET, RUN_TOKEN:"r".repeat(40), HOST_ACCOUNTS:true, IME_BUILTIN:"0", MISSED_CHECK:"off", RETRY_BASE_MS:1, NCBI_GAP_MS:0, AUDIT_ANCHOR_KEY:"k".repeat(32), ...(ai ? { OPENAI_API_KEY:process.env.OPENAI_API_KEY || "synthetic-benchmark-key" } : {}) };
  const call = async (who, path, body = {}, headers = {}) => { const r = await worker.fetch(new Request("http://localhost" + path, { method:"POST", headers:{ "oai-authenticated-user-email":who, "Content-Type":"application/json", ...headers }, body:JSON.stringify(body) }), env); return { status:r.status, body:await r.json().catch(() => ({})) }; };
  const load = async () => JSON.parse(await (await BUCKET.get("bench.json")).text()), save = s => BUCKET.put("bench.json", JSON.stringify(s));
  return { dir, env, call, load, save, tick:() => call("", "/api/synchrony-tick", {}, { Authorization:"Bearer " + env.RUN_TOKEN }) };
}

const lc = x => String(x ?? "").trim().toLowerCase();
const fieldOf = (data, path) => path.split(".").reduce((o, k) => o == null ? o : o[k], data);
const matches = (path, have, want) => { const h = lc(have), w = lc(want); if (!h || !w) return false; if (path.endsWith(".sex")) return h === w || h[0] === w[0]; if (path.endsWith(".dose")) return h.replace(/\s/g, "").startsWith(w.replace(/\s/g, "")); return h === w || h.includes(w); };
const goldPaths = g => Object.fromEntries(Object.entries({ "patient.age":g.age, "patient.sex":g.sex, "products.0.dose":g.dose, "products.0.frequency":g.frequency, "products.0.indication":g.indication, "events.0.verbatim":g.event, "events.0.outcome":g.outcome }).filter(([, v]) => v));

export async function runBenchmark({ ai, provider = simulatedProvider(), optimize, prepareOnly } = {}) {
  const run = await makeRun(ai);
  if (optimize) { const s = await run.load(); for (const [k, v] of Object.entries(optimize)) s.settings[k] = v && typeof v === "object" && !Array.isArray(v) ? { ...(s.settings[k] || {}), ...v } : v; await run.save(s); }
  const real = globalThis.fetch; if (ai) globalThis.fetch = provider;
  const started = new Date().toISOString().slice(0, 10);
  try {
    // 1. Scheduled screening of everything pulled (AI screening runs here when it is on).
    for (let i = 0; i < 12; i++) { const r = await run.tick(); if (r.status !== 200) throw new Error("tick failed: " + JSON.stringify(r.body)); if (!r.body.aiScreened) break; }
    // 2. The screener records the decision from the answer key, as a person would after reading the article.
    let s = await run.load();
    for (const c of CASES) { const a = s.assignments.find(x => x.pmid === c.pmid); a.disposition = { value:c.disposition, by:SCREENER, at:new Date().toISOString(), reason:c.disposition === "excluded" ? "Not an individual human case" : "" }; a.status = "Complete"; }
    await run.save(s);
    // 3. Synchrony prepares cases and drafts; automation runs (AI data entry and AI check when on). Screening of decided articles continues on later ticks, as in production.
    for (let i = 0; i < 20; i++) { const r = await run.tick(); if (r.status !== 200) throw new Error("tick failed: " + JSON.stringify(r.body)); }
  } finally { globalThis.fetch = real; }
  if (prepareOnly) return { dir:run.dir };
  // 4. The simulated reviewer confirms or corrects every proposed value against the answer key, fills what is missing, and approves.
  const s = await run.load(), quality = { goldCases:0, foundCases:0, missedCases:[], heldForReview:[], extraEvents:0, extraCases:0, goldFields:0, prefilledCorrect:0, prefilledWrong:0, emptyFields:0, reviewerActions:0, unsupportedProposals:0 };
  const usedCases = new Set();
  for (const c of CASES) for (const g of c.gold) {
    quality.goldCases++;
    const hit = s.cases.find(x => x.pmid === c.pmid && !usedCases.has(x.id) && (x.data?.events || []).some(e => matches("events.0.verbatim", e.verbatim?.value, g.event)));
    if (!hit) {
      // A case the engine held back with a named exception is routed to a reviewer; one with no exception was missed silently.
      const issues = (s.assignments.find(a => a.pmid === c.pmid)?.synchrony?.issues || []).map(i => i.text);
      (issues.length ? quality.heldForReview : quality.missedCases).push(c.key + ": " + g.event + (issues.length ? " (" + issues[issues.length - 1] + ")" : "")); quality.reviewerActions += 4; continue;
    }
    usedCases.add(hit.id); quality.foundCases++;
    const proposals = [...(hit.aiFill?.proposals || []), ...(hit.preparation?.ai?.proposals || [])];
    for (const p of proposals) { const want = goldPaths(g)[p.path]; if (want !== undefined && !matches(p.path, p.value, want)) quality.unsupportedProposals++; }
    for (const [path, want] of Object.entries(goldPaths(g))) {
      quality.goldFields++;
      const f = fieldOf(hit.data, path), have = f?.value;
      if (have && matches(path, have, want)) { quality.prefilledCorrect++; if (f.state === "proposed") { quality.reviewerActions++; f.state = "accepted"; } }
      else if (have) { quality.prefilledWrong++; quality.reviewerActions++; f.value = want; f.state = "edited"; }
      else { quality.emptyFields++; quality.reviewerActions++; if (f && typeof f === "object") { f.value = want; f.state = "edited"; } }
    }
    // Events the engine added that the answer key does not contain (for example from a discussion section) must be removed by the reviewer.
    const wrongEvents = (hit.data.events || []).filter(e => e.verbatim?.value && !matches("events.0.verbatim", e.verbatim.value, g.event));
    quality.extraEvents += wrongEvents.length; quality.reviewerActions += wrongEvents.length;
    hit.approval = { status:"approved", by:MANAGER, at:new Date().toISOString(), hash:"benchmark", profile:"ICH" };
  }
  quality.extraCases = s.cases.filter(x => !usedCases.has(x.id)).length;
  await run.save(s);
  const eff = (await run.call(MANAGER, "/api/ai-efficiency", { from:started })).body;
  const perCase = s.cases.filter(c => usedCases.has(c.id)).map(c => (s.aiCalls || []).reduce((n, e) => n + (e.caseId === c.id ? e.tokens : 0), 0));
  return { ai:Boolean(ai), provider:ai ? (process.argv.includes("--live") ? "live" : "simulated") : "none", efficiency:eff, quality,
    supportedFieldAccuracy:quality.goldFields ? Math.round(quality.prefilledCorrect / quality.goldFields * 1000) / 10 : null, perCaseDirectTokens:perCase,
    screeningTriage:Object.fromEntries(CASES.map(c => { const x = s.assignments.find(a => a.pmid === c.pmid)?.aiScreen; return [c.key, x ? x.triage + (x.findings?.length ? " (" + x.findings.map(f => f.term).join(", ") + ")" : "") : "not screened"]; })),
    screeningByArticle:Object.fromEntries(CASES.map(c => [c.key, (s.aiCalls || []).filter(e => e.task === "synchrony.ai.screen" && e.assignmentId === "a-" + c.key).reduce((n, e) => n + e.tokens, 0)])) };
}

export function formatReport(results) {
  const lines = [], row = cells => "| " + cells.join(" | ") + " |";
  for (const r of results) {
    const e = r.efficiency, q = r.quality;
    lines.push("### " + r.name, "", row(["Measure", "Value"]), row(["---", "---"]),
      row(["Median tokens per completed reviewed case", e.medianTokensPerCompletedCase ?? "-"]), row(["Tokens per completed reviewed case (period total / completed)", e.tokensPerCompletedCase ?? "-"]),
      row(["Total tokens / model calls", e.tokens + " / " + e.calls]), row(["Completed reviewed cases", e.completedCases]),
      row(["Supported-field accuracy before review", r.supportedFieldAccuracy + "% (" + q.prefilledCorrect + " of " + q.goldFields + ")"]),
      row(["Wrong prefilled values / unsupported AI proposals", q.prefilledWrong + " / " + q.unsupportedProposals]),
      row(["Missed cases (silently)", q.missedCases.length ? q.missedCases.join("; ") : "0"]), row(["Cases held for review instead of prepared", q.heldForReview.length ? q.heldForReview.join("; ") : "0"]),
      row(["Extra cases / extra events not in the answer key", q.extraCases + " / " + q.extraEvents]),
      row(["Reviewer actions (proxy for reviewer time)", q.reviewerActions]), "");
    const tasks = Object.entries(e.byTask || {});
    if (tasks.length) {
      lines.push(row(["Task", "Calls", "Input", "Output", "Cached", "Retries", "Reused", "Tokens", "Proposals", "Accepted", "Corrected", "Tokens per accepted"]), row(Array(12).fill("---")));
      for (const [k, t] of tasks) lines.push(row([k, t.calls, t.input, t.output, t.cached, t.retries, t.reused, t.tokens, t.proposals, t.accepted, t.corrected, t.tokensPerAcceptedProposal ?? "-"]));
      lines.push("", "Screening result by article: " + Object.entries(r.screeningTriage).map(([k, v]) => k + " " + v).join("; "), "");
      lines.push("Screening tokens by article: " + Object.entries(r.screeningByArticle).map(([k, v]) => k + " " + v).join(", "), "");
    }
  }
  return lines.join("\n");
}

if (import.meta.url === "file://" + process.argv[1]) {
  const live = process.argv.includes("--live");
  if (live && !process.env.OPENAI_API_KEY) { console.error("--live needs OPENAI_API_KEY."); process.exit(1); }
  const provider = live ? globalThis.fetch : simulatedProvider();
  const off = await runBenchmark({ ai:false }), original = await runBenchmark({ ai:true, provider, optimize:{ ai:{ screenPassages:"all", evidenceGate:"off" } } });
  const screened = await runBenchmark({ ai:true, provider, optimize:{ ai:{ evidenceGate:"off" } } }), gated = await runBenchmark({ ai:true, provider });
  console.log(formatReport([{ name:"AI off (rules and dictionaries)", ...off }, { name:"Original AI workflow (every passage screened, no evidence gate)", ...original },
    { name:"Step 1: screening sends clinical passages only", ...screened }, { name:"Step 2: plus the evidence gate for data entry, preparation and the AI check", ...gated }]));
}
