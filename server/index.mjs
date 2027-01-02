// Node host for worker/index.js: file storage, accounts (invite / sign-in / password reset), and an in-process scheduler.
import http from "node:http";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cspFor } from "./csp.mjs";
import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { readFile } from "node:fs/promises";
import worker from "../worker/index.js";
import { FileBucket } from "./storage.mjs";
import { addPendingUser, checkPassword, consumeToken, createToken, peekToken, readUsers, removeUser, setPassword, strongEnough, validEmail } from "./accounts.mjs";
import { mailConfigured, sendMail } from "./mail.mjs";
import { makeScreenshotFn } from "./screenshots.mjs";
import { makeBioEntrez } from "./biopython.mjs";
import { makePdfTextFn } from "./pdftext.mjs";
import { makeOcrFn, looksScanned } from "./ocr.mjs";
import { makeXsdValidator } from "./xsd.mjs";
import { mirrorLibrary } from "./library.mjs";
import { rankEvidence } from "./evidence-search.mjs";
import { synchronyTools } from "./synchrony-tools.mjs";
import { startSidequest, startTemporal } from "./synchrony-automation.mjs";

const e = process.env;
const port = Number(e.PORT || 8787), dataDir = e.DATA_DIR || "/var/lib/literasift";
const secret = e.SESSION_SECRET || "", runToken = e.RUN_TOKEN || "";
if (secret.length < 32 || runToken.length < 32) { console.error("SESSION_SECRET and RUN_TOKEN must each be at least 32 characters."); process.exit(1); }
const secureCookie = e.COOKIE_SECURE !== "false";
const publicUrl = String(e.PUBLIC_URL || "").replace(/\/+$/, "");
// The operational store is SQLite once `node server/store-admin.mjs migrate` has been run; before that the file store is used as before. Article files always stay in the file store.
import { existsSync } from "node:fs";
import { SqliteBucket } from "./sqlitestore.mjs";
import { rehearseRestore } from "./restore-rehearsal.mjs";
const useSqlite = existsSync(dataDir + "/state.db") && e.STORE !== "file";
const bucket = useSqlite ? new SqliteBucket(dataDir + "/state.db", dataDir + "/objects") : new FileBucket(dataDir + "/objects");
console.log("Operational store: " + (useSqlite ? "SQLite (transactional, versioned)" : "file store (run server/store-admin.mjs migrate to move to SQLite)"));
const env = { BUCKET: bucket, RUN_TOKEN: runToken, SEND_MAIL: mailConfigured(e) ? message => sendMail(e, message) : undefined, PUBLIC_URL: publicUrl, NOTIFY_EMAIL: e.NOTIFY_EMAIL, SCHEDULE_MINUTES: e.SCHEDULE_MINUTES, UNPAYWALL_EMAIL: e.UNPAYWALL_EMAIL, CROSSREF_EMAIL: e.CROSSREF_EMAIL,
  SCREENSHOT_ENDPOINT: e.SCREENSHOT_ENDPOINT, SCREENSHOT_TOKEN: e.SCREENSHOT_TOKEN, HOST_ACCOUNTS: true, BOOT_AT: Date.now(), DEFER_EVIDENCE: e.DEFER_EVIDENCE ?? "1", AUDIT_ANCHOR_KEY: e.AUDIT_ANCHOR_KEY || createHmac("sha256", secret).update("literasift-audit-anchor").digest("hex"), LIBRARY_PATH: dataDir + "/library" };

env.PUBMED_TRANSPORT = await makeBioEntrez(e.BIOPYTHON_BIN);
env.RANK_EVIDENCE = rankEvidence;
Object.assign(env, synchronyTools(e));
console.log("NCBI transport: " + (env.PUBMED_TRANSPORT ? "Biopython Bio.Entrez" : "native HTTP"));

const pdfTextFn = await makePdfTextFn(), ocrFn = await makeOcrFn();
// The reader says how it got the text (text layer or OCR) so the evidence record can show it: OCR is used only when the text layer is unusable.
if (pdfTextFn || ocrFn || env.DOCLING_TEXT_FN) env.PDF_TEXT_FN = async (bytes, info = {}) => {
  if (env.DOCLING_TEXT_FN) {
    const structured = await env.DOCLING_TEXT_FN(Buffer.from(bytes)).catch(() => "");
    if (!looksScanned(structured)) {
      info.parser = "docling";
      info.method = "pdf-structured";
      info.textLayerUsable = true;
      return structured;
    }
  }
  const text = pdfTextFn ? await pdfTextFn(bytes).catch(() => "") : "";
  info.parser = pdfTextFn ? "pdfjs-dist" : "none";
  if (!looksScanned(text)) { info.method = "pdf-text-layer"; info.textLayerUsable = true; return text; }
  if (ocrFn) { const ocr = await ocrFn(bytes).catch(() => ""); if (ocr) { info.method = "ocr"; info.parser = "tesseract + pdftoppm"; info.textLayerUsable = false; return ocr; } }
  info.method = text ? "pdf-text-layer" : "none"; info.textLayerUsable = false;
  return text;
};
console.log(pdfTextFn ? "PDF text: on" : "PDF text: off (run deploy/enable-pdf-text.sh to read PDF full texts)", "|", ocrFn ? "OCR: on" : "OCR: off (run deploy/enable-ocr.sh to read scanned PDFs)");
const xsdValidator = await makeXsdValidator();
if (xsdValidator) env.XSD_VALIDATE = xsdValidator;
console.log(xsdValidator ? "E2B schema validation: on" : "E2B schema validation: off (run deploy/enable-xsd.sh)");
const screenshotFn = await makeScreenshotFn();
if (screenshotFn) env.SCREENSHOT_FN = screenshotFn;
console.log(screenshotFn ? "Local screenshots: on" : "Local screenshots: off (run deploy/enable-screenshots.sh to turn on)");
console.log(mailConfigured(e) ? "Email: on" : "Email: off (invite and reset links are shown to managers instead)", publicUrl ? "" : "| PUBLIC_URL not set: forgot-password emails are disabled");

// The updater writes the deployed commit next to the app, so /healthz shows which version is running.
const deployedVersion = () => readFile(new URL("../.version", import.meta.url), "utf8").then(v => v.trim().slice(0, 12), () => "dev");
const sign = value => createHmac("sha256", secret).update(value).digest("base64url");
const makeSession = (email, v) => { const body = Buffer.from(JSON.stringify({ e: email, v: v || 0, x: Date.now() + 7 * 86400000 })).toString("base64url"); return body + "." + sign(body); };
function readSession(req) {
  const raw = /(?:^|;\s*)ls=([^;]+)/.exec(req.headers.cookie || "")?.[1] || "";
  const [body, mac] = raw.split(".");
  if (!body || !mac || mac.length !== sign(body).length || !timingSafeEqual(Buffer.from(mac), Buffer.from(sign(body)))) return null;
  try { const s = JSON.parse(Buffer.from(body, "base64url").toString()); return s.x > Date.now() ? { email: String(s.e).toLowerCase(), v: s.v || 0 } : null; } catch { return null; }
}
const cookieFor = (email, v) => "ls=" + makeSession(email, v) + "; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800" + (secureCookie ? "; Secure" : "");
const security = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  // Responses that are not pages run no script. Each HTML page gets its own policy listing the hashes of its scripts (server/csp.mjs).
  "Content-Security-Policy": "default-src 'self'; script-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'" };
// The worker's own security headers (for example a stored PDF allowed in LiteraSift's own frame) replace the defaults of the same name,
// whatever their case, so a response never carries two conflicting X-Frame-Options or Content-Security-Policy headers.
const withSecurity = out => { const own = new Set(Object.keys(out).map(k => k.toLowerCase())), base = {}; for (const [k, v] of Object.entries(security)) if (!own.has(k.toLowerCase())) base[k] = v; return { ...base, ...out }; };
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const html = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" };
const json = { "Content-Type": "application/json", "Cache-Control": "no-store" };
// Public pages (sign-in landing, password recovery, invitations) share one world: a stack of brass test sieves on graphite.
const FONT_FILES = new Set(["barlow-400-latin", "barlow-500-latin", "barlow-600-latin", "barlow-condensed-500-latin", "barlow-condensed-700-latin"]);
const fontFaces = [["Barlow", 400, "barlow-400-latin"], ["Barlow", 500, "barlow-500-latin"], ["Barlow", 600, "barlow-600-latin"], ["Barlow Condensed", 500, "barlow-condensed-500-latin"], ["Barlow Condensed", 700, "barlow-condensed-700-latin"]]
  .map(([family, weight, file]) => `@font-face{font-family:"${family}";font-style:normal;font-weight:${weight};font-display:swap;src:url("/fonts/${file}.woff2") format("woff2")}`).join("");
// Woven wire mesh drawn as an SVG tile (two by two cells so the wires go over and under); a smaller pitch reads as a finer sieve.
const mesh = pitch => {
  const t = pitch * 2, a = pitch / 2, c = pitch * 1.5, w = Math.max(1.2, pitch * .16).toFixed(2), wire = `stroke="#9a9384" stroke-opacity=".5" stroke-width="${w}" stroke-linecap="butt"`, d = (pitch * .45).toFixed(2);
  const over = (x, y, horizontal) => horizontal ? `<path d="M${x - d} ${y}H${+x + +d}" ${wire}/>` : `<path d="M${x} ${y - d}V${+y + +d}" ${wire}/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${t}" height="${t}"><path d="M0 ${a}H${t}M0 ${c}H${t}M${a} 0V${t}M${c} 0V${t}" ${wire}/>${over(a, a, true)}${over(c, c, true)}${over(c, a, false)}${over(a, c, false)}</svg>`;
  return `url('data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, "%27")}')`;
};
const page = (title, inner, { styles = "", bodyClass = "" } = {}) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><meta name="theme-color" content="#1c1b19"><title>${esc(title)} · LiteraSift</title><link rel="icon" type="image/svg+xml" href="${worker.FAVICON}"><link rel="preload" href="/fonts/barlow-condensed-700-latin.woff2" as="font" type="font/woff2" crossorigin><style>${fontFaces}
:root{--ground:#1c1b19;--ground-2:#25241f;--ink:#f1ede3;--ink-2:#c3bcac;--ink-3:#9d968a;--brass:#b98b3e;--brass-hi:#ecc77d;--brass-lo:#6e5020;--plate:#efe9db;--plate-ink:#24221d;--amber:#f0b429;--alert:#ffb4a6;--good:#b4e3b0;--cond:"Barlow Condensed","Arial Narrow",sans-serif;--body:"Barlow",system-ui,sans-serif}
*{box-sizing:border-box}html{background:var(--ground);scrollbar-color:var(--brass-lo) var(--ground)}
body{margin:0;min-height:100vh;background:var(--ground);color:var(--ink);font:16px/1.55 var(--body);-webkit-font-smoothing:antialiased}
::selection{background:var(--amber);color:var(--plate-ink)}
a{color:var(--brass-hi);text-underline-offset:4px;text-decoration-thickness:1px}a:hover{color:var(--amber)}
:focus-visible{outline:2px solid var(--amber);outline-offset:3px;border-radius:2px}
.rim{position:relative;background:linear-gradient(180deg,var(--brass-hi) 0,#d3a95c 14%,var(--brass) 46%,#8f6a2c 82%,var(--brass-lo) 100%);box-shadow:inset 0 1px 0 #fff3d055,inset 0 -1px 0 #0006,0 10px 22px -14px #000}
.plate{display:inline-flex;align-items:baseline;gap:10px;background:var(--plate);color:var(--plate-ink);font:700 15px/1 var(--cond);letter-spacing:.12em;text-transform:uppercase;padding:7px 12px 6px;border-radius:2px;box-shadow:inset 0 1px 2px #0003,0 1px 0 #fff6}
.plate b{font-weight:500;letter-spacing:.08em;color:#5d5546}
label{display:grid;gap:6px;font:600 13px/1.2 var(--cond);letter-spacing:.14em;text-transform:uppercase;color:var(--plate-ink)}
input{width:100%;min-height:46px;padding:10px 12px;border:1px solid #8a7f68;border-radius:2px;background:#fbf8f1;color:var(--plate-ink);font:500 16px/1.3 var(--body);letter-spacing:0;text-transform:none;box-shadow:inset 0 2px 3px #0000001f}
input:focus{outline:2px solid var(--plate-ink);outline-offset:1px;border-color:var(--plate-ink)}
input::placeholder{color:#6f6656}
button{min-height:46px;padding:0 22px;border:0;border-radius:2px;background:var(--amber);color:var(--plate-ink);font:700 17px/1 var(--cond);letter-spacing:.12em;text-transform:uppercase;cursor:pointer;box-shadow:inset 0 -2px 0 #0003,0 6px 14px -8px #000;transition:background .2s,transform .2s cubic-bezier(.16,1,.3,1)}
button:hover{background:#ffc94d}button:active{transform:translateY(1px)}button:focus-visible{outline:2px solid var(--plate-ink);outline-offset:2px;box-shadow:0 0 0 5px var(--amber)}
.msg{margin:0;font:500 15px/1.4 var(--body);padding:9px 12px;border-radius:2px}.err{background:#3b1f1a;color:var(--alert);border:1px solid #7a3a2e}.ok{background:#1f3320;color:var(--good);border:1px solid #3f6b3c}
.solo{min-height:100vh;display:grid;place-items:center;padding:24px}
.solo-tier{width:min(480px,100%)}
.solo-tier>.rim{display:flex;align-items:center;justify-content:space-between;gap:14px;min-height:58px;padding:10px 18px;border-radius:4px 4px 0 0}
.solo-tier h1.plate{margin:0;font-size:19px}
.solo-tier .bed{display:grid;gap:16px;padding:26px 22px 22px;background:var(--ground-2);border:1px solid #3a372f;border-top:0}
.solo-tier .mesh{height:30px;border:1px solid #3a372f;border-top:0;border-radius:0 0 4px 4px}
.solo-tier p{margin:0;color:var(--ink-2)}
.solo-tier label{color:var(--ink-2)}
.solo-brand{display:block;margin:0 0 18px}.solo-brand svg{width:170px;height:auto;display:block;color:var(--ink)}
.solo-brand svg tspan:last-child{fill:var(--brass-hi)}
${styles}</style><body class="${esc(bodyClass)}">${inner}</body></html>`;
const brand = () => `<a class="solo-brand" href="/login" aria-label="LiteraSift sign in">${worker.logoLockup("")}</a>`;
const solo = (title, heading, body, { action = "" } = {}) => page(title, `<main class="solo"><div class="solo-tier">${brand()}<div class="rim"><h1 class="plate">${esc(heading)}</h1><span class="dot" aria-hidden="true"></span></div>${action ? `<form class="bed" method="post" action="${action}">${body}</form>` : `<div class="bed">${body}</div>`}<div class="mesh" style="background:${mesh(10)},var(--ground)" aria-hidden="true"></div></div></main>`);

// Sample week shown on the landing page. Synthetic: no client, product or person is real.
const tiers = [
  { no: 1, name: "Pull", out: "412 stored · 0 missing", pitch: 16, title: "Every client's PubMed searches run on schedule.",
    text: "Saved searches run per client and molecule at the client's own start time and date basis, and missed days are caught up. The client's alert e-mails are reconciled PMID by PMID against what was pulled.",
    held: "Already in the library", heldN: "23", rows: [["Expected", "412"], ["Stored", "412"], ["New", "389"], ["Already held", "23"], ["Missing", "0"], ["Unavailable", "0"]] },
  { no: 2, name: "Screen", out: "37 kept for safety review", pitch: 13, title: "A screener decides. Suggestions only suggest.",
    text: "Each article gets serious or non-serious and IME tags, with an automatic label check against the SmPC. Citation XML, open full text and snapshots are captured in their own queue.",
    held: "No safety information for the product", heldN: "375", items: [["Sample S-0118", "Animal study only"], ["Sample S-0274", "Product not named in full text"]] },
  { no: 3, name: "QC", out: "37 agreed · 2 sent back", pitch: 10, title: "QC agrees or sends it back, with a reason.",
    text: "Every routing step and every bulk change carries a named person, a reason and an audit record.",
    held: "Returned to the screener, corrected", heldN: "2", items: [["Sample S-0391", "Seriousness missing"], ["Sample S-0507", "Second suspect drug not tagged"]] },
  { no: 4, name: "Medical review", out: "6 cases prepared", pitch: 8, title: "Cases built from the source, clocks running.",
    text: "Patient-specific drafts carry their source evidence. Duplicates and follow-ups are linked, reporting clocks run from the receipt date, and cases leave as Word, CIOMS and E2B(R3).",
    held: "No identifiable patient, reported without a case", heldN: "31" }
];
const pan = ["Rejected articles report", "Safety-present report", "Article workbook", "Count image", "Client pack (ZIP)", "CIOMS and E2B(R3)"];
const landingStyles = `
.landing{overflow-x:hidden}
.ls-bar{display:flex;justify-content:space-between;align-items:center;gap:20px;padding:18px 0}
.ls-bar .brand svg{width:158px;height:auto;display:block;color:var(--ink)}.ls-bar .brand svg tspan:last-child{fill:var(--brass-hi)}
.ls-bar nav{display:flex;gap:26px;font:600 14px/1 var(--cond);letter-spacing:.16em;text-transform:uppercase}
.ls-bar nav a{color:var(--ink-2);text-decoration:none;padding:8px 0}.ls-bar nav a:hover{color:var(--ink)}
.ls-wrap{width:min(1240px,100% - 2*clamp(20px,5vw,72px));margin-inline:auto}
.ls-head{display:grid;grid-template-columns:minmax(0,8fr) minmax(0,4fr);gap:clamp(24px,4vw,64px);align-items:end;padding:clamp(28px,6vh,72px) 0 clamp(26px,4vh,44px)}
.ls-head h1{margin:0;font:700 clamp(46px,6.6vw,96px)/.88 var(--cond);letter-spacing:-.01em;text-transform:uppercase;text-wrap:balance}
.ls-head h1 em{font-style:normal;color:var(--brass-hi)}
.ls-head p{margin:0;max-width:40ch;color:var(--ink-2);font-size:17px}
.lid{background:linear-gradient(180deg,var(--brass-hi) 0,#dcb36a 30%,#cfa255 100%);border-radius:4px 4px 0 0;padding:16px clamp(16px,2.4vw,28px)}
.lid form{display:grid;grid-template-columns:auto minmax(0,1fr) minmax(0,1fr) auto;gap:14px 18px;align-items:end}
.lid .plate{align-self:center}
.lid .links{grid-column:2/-1;display:flex;justify-content:space-between;gap:12px;font:500 14px/1.3 var(--body);color:#2a2110}
.lid .links a{color:#241703;font-weight:600}
.lid .msg{grid-column:2/-1}
.stack{position:relative;padding-bottom:clamp(60px,10vh,120px)}
.tier{position:relative}
.tier>.rim{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:54px;padding:8px clamp(16px,2.4vw,28px)}
.out{font:600 15px/1.2 var(--cond);letter-spacing:.08em;text-transform:uppercase;color:#231a08;font-variant-numeric:tabular-nums}
.dot{width:14px;height:14px;border-radius:50%;background:#3a2a0e;box-shadow:inset 0 1px 2px #000a;flex:none}
.bed{display:grid;grid-template-columns:minmax(0,7fr) minmax(0,5fr);gap:clamp(20px,4vw,56px);padding:clamp(26px,4vw,46px) clamp(16px,2.4vw,28px) clamp(34px,5vw,60px);border-inline:1px solid #34322b}
.bed>div:first-child{align-self:start;background:var(--ground);box-shadow:0 0 0 14px var(--ground)}
.bed h2{margin:0 0 12px;font:700 clamp(28px,3vw,40px)/1 var(--cond);letter-spacing:.01em;text-transform:uppercase;text-wrap:balance}
.bed p{margin:0;max-width:60ch;color:var(--ink-2)}
.held{position:relative;align-self:start;background:var(--plate);color:var(--plate-ink);padding:22px 20px 16px;display:grid;gap:10px;border-radius:2px;box-shadow:0 14px 26px -18px #000,0 2px 4px #0005;rotate:-.6deg}
.held::before{content:"";position:absolute;top:9px;left:50%;width:9px;height:9px;margin-left:-4.5px;border-radius:50%;background:var(--ground);box-shadow:inset 0 1px 2px #000}
.held h3{margin:0;display:flex;justify-content:space-between;gap:12px;font:700 14px/1.25 var(--cond);letter-spacing:.12em;text-transform:uppercase;color:#4a4232}
.held h3 span{color:var(--plate-ink);font-size:26px;letter-spacing:0;font-variant-numeric:tabular-nums}
.held ul,.held dl{margin:0;padding:0;list-style:none;display:grid;gap:6px}
.held li{display:flex;justify-content:space-between;gap:12px;font-size:14px;border-top:1px dashed #b5aa92;padding-top:6px}
.held li span:first-child{white-space:nowrap;font-variant-numeric:tabular-nums;font-weight:600}.held li span:last-child{color:#4a4232;text-align:right}
.held dl{grid-template-columns:repeat(3,1fr);gap:8px}
.held dl div{border-top:1px dashed #b5aa92;padding-top:6px}
.held dt{font:600 12px/1.2 var(--cond);letter-spacing:.12em;text-transform:uppercase;color:#5a5141}
.held dd{margin:2px 0 0;font:700 24px/1 var(--cond);font-variant-numeric:tabular-nums}
.held .sample{color:#5a5141}
.sample{font:600 12px/1.2 var(--cond);letter-spacing:.14em;text-transform:uppercase;color:var(--ink-3)}
.pan>.rim{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:54px;padding:8px clamp(16px,2.4vw,28px)}
.pan .bowl{display:grid;grid-template-columns:minmax(0,7fr) minmax(0,5fr);gap:clamp(20px,4vw,56px);padding:clamp(26px,4vw,46px) clamp(16px,2.4vw,28px) 18px;border-inline:1px solid #34322b}
.pan h2{margin:0 0 12px;font:700 clamp(30px,3.4vw,46px)/1 var(--cond);text-transform:uppercase}
.pan ul{margin:0;padding:0;list-style:none;display:flex;flex-wrap:wrap;gap:8px;align-content:start}
.pan li{background:var(--plate);color:var(--plate-ink);font:600 14px/1 var(--cond);letter-spacing:.1em;text-transform:uppercase;padding:8px 10px;border-radius:2px}
.pan p{margin:0;color:var(--ink-2);max-width:60ch}
.pan svg.dish{display:block;width:100%;height:auto}
.drop{position:absolute;top:0;right:clamp(16px,2.4vw,28px);width:16px;height:16px;margin-right:-1px;border-radius:50%;background:var(--amber);box-shadow:0 0 0 4px #f0b42933,inset 0 -2px 2px #0003;opacity:0;transition:transform 1s cubic-bezier(.16,1,.3,1),opacity .4s;z-index:2;pointer-events:none}
.ls-foot{display:flex;flex-wrap:wrap;justify-content:space-between;gap:16px;padding:28px 0 40px;border-top:1px solid #34322b;color:var(--ink-3);font-size:14px}
.tier .bed{background:var(--mesh),var(--ground)}
@keyframes shake{0%,100%{transform:translateX(0)}20%{transform:translateX(-3px)}40%{transform:translateX(3px)}60%{transform:translateX(-2px)}80%{transform:translateX(1px)}}
.tier.shake>.bed{animation:shake .5s cubic-bezier(.16,1,.3,1)}
@media(prefers-reduced-motion:reduce){.tier.shake>.bed{animation:none}.drop{transition:opacity .2s}}
@media(max-width:900px){.ls-head{grid-template-columns:1fr;align-items:start}.lid form{grid-template-columns:1fr 1fr}.lid .plate{grid-column:1/-1;justify-self:start}.lid button{grid-column:1/-1}.lid .links,.lid .msg{grid-column:1/-1}.bed,.pan .bowl{grid-template-columns:1fr}.held dl{grid-template-columns:repeat(3,1fr)}}
@media(max-width:560px){.ls-bar nav a[href="#stack"]{display:none}.lid form{grid-template-columns:1fr}.tier>.rim{flex-wrap:wrap}.out{width:100%;order:3}.pan>.rim{flex-wrap:wrap}}
`;
const tierHtml = t => `<section class="tier" id="tier-${t.no}" style="--mesh:${mesh(t.pitch)}" aria-labelledby="tier-${t.no}-h">
<div class="rim"><span class="plate">No. ${t.no} <b>${esc(t.name)}</b></span><span class="out"><span class="sr">Sample week: </span>${esc(t.out)}</span><span class="dot" aria-hidden="true"></span></div>
<div class="bed"><div><h2 id="tier-${t.no}-h">${esc(t.title)}</h2><p>${esc(t.text)}</p></div>
<aside class="held" aria-label="Held back at this stage, sample week"><h3>${t.rows ? "Run summary" : "Held back: " + esc(t.held)}<span>${t.rows ? "" : esc(t.heldN)}</span></h3>
${t.rows ? `<dl>${t.rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>` : t.items ? `<ul>${t.items.map(([a, b]) => `<li><span>${a}</span><span>${b}</span></li>`).join("")}</ul>` : ""}
<span class="sample">Sample week · synthetic data</span></aside></div></section>`;
const loginPage = (error = "", notice = "", email = "") => page("Sign in", `<header class="ls-bar ls-wrap">
<a class="brand" href="/login" aria-label="LiteraSift">${worker.logoLockup("")}</a><nav aria-label="Page"><a href="#stack">How it sifts</a><a href="#lid">Sign in</a></nav></header>
<main>
<div class="ls-wrap">
<div class="ls-head"><h1>Everything PubMed publishes on your products. <em>Sifted to what you must report.</em></h1>
<p>LiteraSift runs each client's literature searches on schedule and passes every article through screening, QC and medical review. Each stage holds back what should not pass, with a person, a reason and a record.</p></div>
<div class="lid rim" id="lid"><form method="post" action="/login" aria-labelledby="lid-h">
<span class="plate" id="lid-h">Team sign-in</span>
<label>Email<input name="email" type="email" autocomplete="username" value="${esc(email)}" required></label>
<label>Password<input name="password" type="password" autocomplete="current-password" required></label>
<button type="submit">Sign in</button>
${error ? `<p class="msg err" role="alert">${esc(error)}</p>` : ""}${notice ? `<p class="msg ok" role="status">${esc(notice)}</p>` : ""}
<div class="links"><a href="/forgot">Forgot your password?</a><span>Accounts are created by invitation from your manager.</span></div>
</form></div>
<div class="stack" id="stack">${tiers.map(tierHtml).join("")}
<section class="pan" id="pan" aria-labelledby="pan-h"><div class="rim"><span class="plate">Pan <b>Delivery</b></span><span class="out">1 client pack · on time</span><span class="dot" aria-hidden="true"></span></div>
<div class="bowl"><div><h2 id="pan-h">The client pack leaves on time.</h2><p>The same selection feeds every output, so the counts in the reports match the counts in the workbook.</p></div>
<ul aria-label="Outputs">${pan.map(p => `<li>${esc(p)}</li>`).join("")}</ul></div>
<svg class="dish" viewBox="0 0 1000 70" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="dishg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ecc77d"/><stop offset=".35" stop-color="#b98b3e"/><stop offset="1" stop-color="#5e441b"/></linearGradient></defs><path d="M0 0H1000V10C1000 10 985 58 940 62H60C15 58 0 10 0 10Z" fill="url(#dishg)"/><path d="M0 1.5H1000" stroke="#fff3d0" stroke-opacity=".45"/></svg></section><span class="drop" aria-hidden="true"></span></div>
<footer class="ls-foot"><span>LiteraSift · literature screening for pharmacovigilance</span><span>Sample figures on this page are synthetic.</span></footer>
</div></main>
<script>(()=>{const stack=document.getElementById("stack"),drop=stack.querySelector(".drop"),els=[...stack.querySelectorAll(".tier,.pan")];
const go=el=>{const d=el.querySelector(".rim .dot");const pan=el.classList.contains("pan"),dish=el.querySelector(".dish");const y=pan?el.offsetTop+el.offsetHeight-dish.getBoundingClientRect().height*.55:el.offsetTop+d.offsetTop+(d.offsetHeight-16)/2;const x=pan?-(drop.offsetParent.clientWidth/2-parseFloat(getComputedStyle(drop).right)-8):0;drop.style.opacity=1;drop.style.transform="translate("+x+"px,"+y+"px)"};
if(!("IntersectionObserver" in window)){go(els[els.length-1]);return}
let last=null;const io=new IntersectionObserver(es=>es.forEach(x=>{if(!x.isIntersecting)return;const el=x.target;if(last&&els.indexOf(el)<=els.indexOf(last))return;last=el;go(el);if(el.classList.contains("tier")){el.classList.add("shake");setTimeout(()=>el.classList.remove("shake"),600)}}),{rootMargin:"0px 0px -40% 0px"});
els.forEach(t=>io.observe(t));addEventListener("resize",()=>last&&go(last))})();</script>`, { styles: landingStyles + ".sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}", bodyClass: "landing" });
const forgotPage = (message = "") => solo("Reset password", "Reset your password", `<p>Enter your account email and we'll send a reset link.</p>${message ? `<p class="msg ok" role="status">${esc(message)}</p>` : ""}
<label>Email<input name="email" type="email" autocomplete="username" required autofocus></label><button>Send reset link</button><a href="/login">Back to sign in</a>`, { action: "/forgot" });
const resetPage = (token, invite, error = "") => solo(invite ? "Set your password" : "Choose a new password", invite ? "Welcome to LiteraSift" : "Choose a new password", `<p>${invite ? "Set a password to finish creating your account." : "Pick a new password for your account."} Use at least 12 characters.</p>${error ? `<p class="msg err" role="alert">${esc(error)}</p>` : ""}
<input type="hidden" name="token" value="${esc(token)}"><label>New password<input name="password" type="password" autocomplete="new-password" minlength="12" required autofocus></label><label>Confirm password<input name="confirm" type="password" autocomplete="new-password" minlength="12" required></label><button>${invite ? "Create account" : "Save password"}</button>`, { action: "/reset" });
const invalidLink = () => solo("Link expired", "This link has expired", `<p>Request a new one with "Forgot your password?", or ask a manager to send you another.</p><a href="/forgot">Reset your password</a>`);

const failures = new Map();
const blocked = (key, limit = 8) => (failures.get(key) || []).filter(t => t > Date.now() - 900000).length >= limit;
const fail = key => failures.set(key, [...(failures.get(key) || []).filter(t => t > Date.now() - 900000), Date.now()]);
async function readBody(req, limit = 2_000_000) {
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > limit) throw Object.assign(new Error("Request too large."), { status: 413 }); chunks.push(chunk); }
  return Buffer.concat(chunks);
}
function sendMaybeGzip(req, res, status, headers, buf) {
  const out = { ...headers }; delete out["content-length"];
  if (buf.length > 1024 && /\bgzip\b/.test(String(req.headers["accept-encoding"] || "")) && !out["content-encoding"]) { buf = gzipSync(buf, { level: 5 }); out["content-encoding"] = "gzip"; out.vary = "Accept-Encoding"; }
  res.writeHead(status, { ...withSecurity(out), "content-length": buf.length }); res.end(buf);
}
const isHtml = headers => /^text\/html/i.test(String(Object.entries(headers).find(([k]) => k.toLowerCase() === "content-type")?.[1] || ""));
const send = (res, status, body, headers = {}) => { res.writeHead(status, { ...security, ...(isHtml(headers) && typeof body === "string" ? { "Content-Security-Policy": cspFor(body) } : {}), ...headers }); res.end(body); };
const reply = (res, status, data) => send(res, status, JSON.stringify(data), json);
const record = (by, action, target = "", detail = "") => worker.audit(env, { by, action, target, detail }).catch(() => {});
const asWorker = (email, path, method = "GET", body) => worker.fetch(new Request("http://localhost" + path, { method, headers: { "oai-authenticated-user-email": email, "Content-Type": "application/json" }, body }), env);

async function sendAccountMail(kind, to, link, inviter) {
  const text = kind === "invite"
    ? `${inviter || "A LiteraSift manager"} invited you to LiteraSift, the literature screening workspace.\n\nSet your password and sign in:\n${link}\n\nThis link works once and expires in 7 days.\n`
    : `Someone asked to reset the password for this LiteraSift account.\n\nChoose a new password:\n${link}\n\nThis link works once and expires in 1 hour. If you didn't ask for it, you can ignore this email.\n`;
  await sendMail(e, { to, subject: kind === "invite" ? "You're invited to LiteraSift" : "Reset your LiteraSift password", text });
}

async function handler(req, res) {
  const url = new URL(req.url, "http://localhost"), path = url.pathname;
  if (path.startsWith("/fonts/") && req.method === "GET") {
    const name = path.slice(7).replace(/\.woff2$/, "");
    if (!FONT_FILES.has(name)) return send(res, 404, "Not found", { "Content-Type": "text/plain" });
    return send(res, 200, await readFile(new URL("./fonts/" + name + ".woff2", import.meta.url)), { "Content-Type": "font/woff2", "Cache-Control": "public, max-age=31536000, immutable" });
  }
  if (path === "/healthz") return send(res, 200, "ok " + await deployedVersion(), {
    "Content-Type": "text/plain",
    "X-LiteraSift-NCBI": env.PUBMED_TRANSPORT ? "bio-entrez" : "native-http",
    "X-LiteraSift-Synchrony": [
      env.DOCX_TEXT_FN && "mammoth", env.DOCLING_TEXT_FN && "docling",
      env.CITATION_MATCH_FN && "rapidfuzz", env.SIDEQUEST_EXPORTS && "sidequest",
      env.TEMPORAL_FOLLOWUPS && "temporal",
    ].filter(Boolean).join(",") || "built-in",
  });
  const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
  const form = async () => new URLSearchParams((await readBody(req, 10000)).toString());

  if (path === "/login" && req.method === "GET") return send(res, 200, loginPage("", url.searchParams.get("done") ? "Password saved. Sign in with your new password." : ""), html);
  if (path === "/login" && req.method === "POST") {
    const f = await form(), email = String(f.get("email") || "").trim().toLowerCase(), password = String(f.get("password") || "");
    const keys = ["ip:" + ip, "email:" + email];
    if (keys.some(k => blocked(k))) return send(res, 429, loginPage("Too many attempts. Try again in 15 minutes.", "", email), html);
    const users = await readUsers();
    if (!(await checkPassword(Object.hasOwn(users, email) ? users[email] : null, password))) { keys.forEach(fail); await record("anonymous", "login.failed", email.slice(0, 200), "ip " + ip); return send(res, 401, loginPage("Incorrect email or password.", "", email), html); }
    await record(email, "login", "", "ip " + ip);
    return send(res, 303, "", { Location: "/", "Set-Cookie": cookieFor(email, users[email].v) });
  }
  if (path === "/logout" && req.method === "POST") { const who = readSession(req)?.email; if (who) await record(who, "logout"); }
  if (path === "/logout" && req.method === "POST") return send(res, 303, "", { Location: "/login", "Set-Cookie": "ls=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0" + (secureCookie ? "; Secure" : ""), "Clear-Site-Data": "\"storage\"" });

  // Password recovery: always answers the same way so it cannot be used to discover which emails have accounts.
  if (path === "/forgot" && req.method === "GET") return send(res, 200, forgotPage(), html);
  if (path === "/forgot" && req.method === "POST") {
    const email = String((await form()).get("email") || "").trim().toLowerCase();
    const keys = ["forgot-ip:" + ip, "forgot-email:" + email];
    const message = mailConfigured(e) && publicUrl ? "If that email has an account, a reset link is on its way. It expires in 1 hour."
      : "Email isn't set up on this server yet. Ask a manager to send you a reset link.";
    if (keys.some(k => blocked(k, 5)) || !validEmail(email)) return send(res, 200, forgotPage(message), html);
    keys.forEach(fail);
    const users = await readUsers();
    if (Object.hasOwn(users, email) && mailConfigured(e) && publicUrl) {
      await record("anonymous", "password.forgot", email, "ip " + ip);
      try { await sendAccountMail("reset", email, publicUrl + "/reset?token=" + await createToken(email, "reset")); } catch (error) { console.error("Reset email failed:", error.message); }
    }
    return send(res, 200, forgotPage(message), html);
  }
  if (path === "/reset" && req.method === "GET") {
    const token = url.searchParams.get("token") || "", t = await peekToken(token);
    return t ? send(res, 200, resetPage(token, t.type === "invite"), html) : send(res, 400, invalidLink(), html);
  }
  if (path === "/reset" && req.method === "POST") {
    const f = await form(), token = String(f.get("token") || ""), password = String(f.get("password") || "");
    if (blocked("reset-ip:" + ip, 20)) return send(res, 429, invalidLink(), html);
    fail("reset-ip:" + ip);
    const t = await peekToken(token);
    if (!t) return send(res, 400, invalidLink(), html);
    if (password !== String(f.get("confirm") || "")) return send(res, 400, resetPage(token, t.type === "invite", "The passwords don't match."), html);
    if (!strongEnough(password, t.email)) return send(res, 400, resetPage(token, t.type === "invite", "Use at least 12 characters, and not your email address."), html);
    const used = await consumeToken(token);
    if (!used) return send(res, 400, invalidLink(), html);
    await setPassword(used.email)(password);
    await record(used.email, used.type === "invite" ? "account.activate" : "password.reset", used.email, "ip " + ip);
    return send(res, 303, "", { Location: "/login?done=1" });
  }

  const bearer = Boolean(req.headers.authorization) && req.headers.authorization === "Bearer " + runToken;
  const users = await readUsers();
  const session = readSession(req);
  const signedIn = Boolean(session) && Object.hasOwn(users, session.email) && Boolean(users[session.email].hash) && (users[session.email].v || 0) === session.v;
  const email = signedIn ? session.email : "";
  const service = bearer && (path === "/api/scheduled" || path === "/mcp");
  // Client portal: a read-only page reached by a long random link, without signing in. Only this exact shape passes, GET only, at most 60 views
  // per address in 15 minutes. The app checks the link against its stored hash and shows only that client's week.
  const portal = (req.method === "GET" || req.method === "HEAD") && /^\/portal\/[A-Za-z0-9_-]{43}(\/word)?$/.test(path);
  if (portal && !signedIn) { if (blocked("portal-" + ip, 60)) return send(res, 429, "Too many requests. Try again later.", { "Content-Type": "text/plain; charset=utf-8" }); fail("portal-" + ip); }
  if (!signedIn && !service && !portal) {
    if (path.startsWith("/api/") || path.startsWith("/host/") || path === "/mcp") return reply(res, 401, { error: "Sign-in required." });
    return send(res, 303, "", { Location: "/login" });
  }
  const sameOrigin = () => { const origin = req.headers.origin; return Boolean(origin) && new URL(origin).host === req.headers.host; };
  if (signedIn && req.method !== "GET" && req.method !== "HEAD" && !sameOrigin()) return reply(res, 403, { error: "Cross-site request blocked." });

  if (path.startsWith("/host/")) {
    if (!signedIn) return reply(res, 401, { error: "Sign-in required." });
    const body = req.method === "POST" ? JSON.parse((await readBody(req, 20000)).toString() || "{}") : {};
    if (path === "/host/change-password" && req.method === "POST") {
      if (blocked("pw-" + email, 5)) return reply(res, 429, { error: "Too many attempts. Try again later." });
      if (!(await checkPassword(users[email], String(body.current || "")))) { fail("pw-" + email); return reply(res, 400, { error: "Your current password is incorrect." }); }
      if (!strongEnough(body.next, email)) return reply(res, 400, { error: "Use at least 12 characters, and not your email address." });
      await setPassword(email)(String(body.next));
      await record(email, "password.change", email);
      return send(res, 200, JSON.stringify({ ok: true }), { ...json, "Set-Cookie": cookieFor(email, (await readUsers())[email].v) });
    }
    const state = await (await asWorker(email, "/api/state")).json();
    if (state.viewer?.role !== "manager") return reply(res, 403, { error: "Manager access required." });
    const origin = req.headers.origin || "", base = publicUrl || origin;
    const deliver = async (kind, to) => {
      const link = base + "/reset?token=" + await createToken(to, kind === "invite" ? "invite" : "reset");
      if (!mailConfigured(e)) return { emailed: false, link };
      try { await sendAccountMail(kind, to, link, state.viewer.name); return { emailed: true }; }
      catch (error) { console.error("Email failed:", error.message); return { emailed: false, link, mailError: "The email could not be sent." }; }
    };
    if (path === "/host/users" && req.method === "GET") {
      const out = {}; for (const [address, u] of Object.entries(users)) out[address] = u.hash ? "active" : "invited";
      return reply(res, 200, { users: out, mail: mailConfigured(e) });
    }
    if (path === "/host/run-tiles" && req.method === "GET") {
      // A PNG sheet of the article tiles for one pull, headed with its search query and date range.
      if (!env.SCREENSHOT_FN?.tiles) return reply(res, 503, { error: "Screenshots are not enabled on this server. Run deploy/enable-screenshots.sh." });
      const run = (state.runs || []).find(r => r.id === url.searchParams.get("run"));
      if (!run) return reply(res, 404, { error: "Pull not found." });
      const articles = (run.ids || []).map(id => state.articles[id]).filter(Boolean);
      const png = await env.SCREENSHOT_FN.tiles(run, articles);
      await record(email, "export.tiles", [run.portfolio, run.molecule].filter(Boolean).join(" · "), run.from + " to " + run.to + ", " + articles.length + " articles");
      return send(res, 200, png, { "Content-Type": "image/png", "Cache-Control": "private, no-store", "Content-Disposition": 'inline; filename="literasift-tiles-' + String(run.molecule || run.portfolio || "pull").replace(/[^A-Za-z0-9_-]+/g, "_") + "-" + run.from + "-to-" + run.to + '.png"' });
    }
    const target = String(body.email || "").trim().toLowerCase();
    if (path === "/host/invite" && req.method === "POST") {
      if (!validEmail(target)) return reply(res, 400, { error: "Enter a valid email address." });
      const profile = await asWorker(email, "/api/profile", "POST", JSON.stringify({ ...body, email: target }));
      if (!profile.ok) return reply(res, profile.status, await profile.json().catch(() => ({ error: "Could not save the profile." })));
      if (Object.hasOwn(users, target) && users[target].hash) return reply(res, 200, { ok: true, existing: true });
      await addPendingUser(target);
      await record(email, "account.invite", target, "role reviewer");
      return reply(res, 200, { ok: true, ...(await deliver("invite", target)) });
    }
    if (path === "/host/set-password" && req.method === "POST") {
      // The manager chooses a starting password; the person can change it afterwards under Account.
      const password = String(body.password || "");
      if (!validEmail(target) || target === email) return reply(res, 400, { error: "Choose another person's email address." });
      if (!(state.profiles || []).some(p => p.email === target)) return reply(res, 404, { error: "Add this person to the team first." });
      if (!strongEnough(password, target)) return reply(res, 400, { error: "Use at least 12 characters, and not the email address." });
      await setPassword(target)(password);
      await record(email, "account.password_set", target, "set by manager; the person can change it");
      return reply(res, 200, { ok: true });
    }
    if (path === "/host/reset-link" && req.method === "POST") {
      if (!Object.hasOwn(users, target) || target === email) return reply(res, 400, { error: "Choose another user's account." });
      await record(email, "account.reset-link", target);
      return reply(res, 200, { ok: true, ...(await deliver(users[target].hash ? "reset" : "invite", target)) });
    }
    if (path === "/host/revoke" && req.method === "POST") {
      if (!Object.hasOwn(users, target) || target === email) return reply(res, 400, { error: "Choose another user's account." });
      await removeUser(target);
      await record(email, "account.revoke", target);
      return reply(res, 200, { ok: true });
    }
    return reply(res, 404, { error: "Route unavailable." });
  }

  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (["host", "connection", "content-length", "transfer-encoding", "cookie", "oai-authenticated-user-email", "x-esign-reauth"].includes(name) || Array.isArray(value)) continue;
    headers.set(name, value);
  }
  if (signedIn) headers.set("oai-authenticated-user-email", email);
  let body = req.method === "GET" || req.method === "HEAD" ? undefined : await readBody(req, path === "/api/fulltext-upload" || path === "/api/ime-upload" || path === "/api/meddra-upload" ? 80_000_000 : path === "/api/synchrony-import" ? 34_000_000 : path === "/api/alert-emails" ? 16_000_000 : 2_000_000);
  // Signing requires the password again. The host checks it, removes it from the request, and tells the app it was verified.
  if (path === "/api/sign" && signedIn && body) {
    let parsed = {}; try { parsed = JSON.parse(body.toString() || "{}"); } catch {}
    const password = String(parsed.password || ""); delete parsed.password;
    if (blocked("esign-" + email, 8)) return reply(res, 429, { error: "Too many attempts. Try again later." });
    if (password && await checkPassword(users[email], password)) headers.set("x-esign-reauth", "1");
    else { fail("esign-" + email); await record(email, "sign.reauth_failed", "", "ip " + ip); return reply(res, 401, { error: "Password incorrect. The record was not signed." }); }
    body = Buffer.from(JSON.stringify(parsed));
  }
  const response = await worker.fetch(new Request(new URL(req.url, "http://localhost"), { method: req.method, headers, body }), env);
  const out = {}; response.headers.forEach((v, k) => { out[k] = v; });
  if (out["content-type"]?.startsWith("text/html")) {
    // Sign out is offered twice: at the bottom of the sidebar, and in the top bar, which stays visible when the sidebar is long or collapsed on a phone.
    const signOut = '<form method="post" action="/logout" style="margin:0"><button class="btn outline sm" type="submit">Sign out</button></form>';
    const doc = (await response.text()).replace('<div class="spacer"></div>', '<div class="spacer"></div><form method="post" action="/logout" style="margin:0 10px 10px"><button class="btn outline sm" style="width:100%" type="submit">Sign out</button></form>')
      .replace('<button class="btn outline icon-btn" id="theme"', '<div style="display:flex;gap:8px;align-items:center">' + signOut + '<button class="btn outline icon-btn" id="theme"').replace('title="Toggle dark mode"></button>', 'title="Toggle dark mode"></button></div>');
    delete out["content-length"];
    if (!Object.keys(out).some(k => k.toLowerCase() === "content-security-policy")) out["content-security-policy"] = cspFor(doc);
    return sendMaybeGzip(req, res, response.status, out, Buffer.from(doc));
  }
  // The JSON the page loads grows with the data (several MB at 10,000 articles), so text responses are compressed when the browser accepts it.
  if (response.body && /^(application\/json|text\/(html|css|csv|plain)|application\/javascript)/.test(out["content-type"] || "") && !out["content-encoding"] && /\bgzip\b/.test(String(req.headers["accept-encoding"] || ""))) {
    return sendMaybeGzip(req, res, response.status, out, Buffer.from(await response.arrayBuffer()));
  }
  res.writeHead(response.status, withSecurity(out));
  if (!response.body) return res.end();
  Readable.fromWeb(response.body).pipe(res);
}
const server = http.createServer((req, res) => handler(req, res).catch(error => {
  if (!res.headersSent) send(res, error.status || 500, JSON.stringify({ error: error.status ? error.message : "Server error." }), json);
  else res.end();
  if (!error.status) console.error(error);
}));
// Behind Caddy: Caddy keeps idle connections to the app open for up to two minutes and reuses them. Node's default closes an idle connection after
// 5 seconds, and a request Caddy sends on a connection Node has just closed comes back as HTTP 502. Keeping connections longer than Caddy does removes that race.
// A long request (a big pull, an export) is not cut off after Node's default 5 minutes either.
server.keepAliveTimeout = Number(e.KEEPALIVE_MS || 130000);
server.headersTimeout = server.keepAliveTimeout + 5000;
server.requestTimeout = Number(e.REQUEST_TIMEOUT_MS || 30 * 60000);
// A failed background promise is logged; it must not stop the server (every page would answer 502 until it restarted, and running pulls would be cut off).
process.on("unhandledRejection", reason => console.error("Unhandled rejection:", reason?.stack || reason));
server.listen(port, e.HOST || "127.0.0.1", () => console.log("LiteraSift listening on " + (e.HOST || "127.0.0.1") + ":" + port));
// P5: on a stop (a deploy restarts the service with SIGTERM), the summaries behind small refreshes are saved first, for at most 5 seconds,
// so the first refresh after the restart is still a small update. Then the process ends as it did before.
let stopping = false;
const stop = async () => {
  if (stopping) return; stopping = true;
  try { const n = await Promise.race([worker.persistDeltas?.(env), new Promise(r => setTimeout(() => r("timeout"), 5000))]); console.log("Saved refresh summaries before stopping:", n); } catch (err) { console.error("Could not save refresh summaries:", err?.message || err); }
  // 5.0: give up this process's job leases, so the next start does not wait for them to expire.
  try { const n = await Promise.race([worker.leases?.releaseAll?.(bucket), new Promise(r => setTimeout(() => r("timeout"), 3000))]); console.log("Released job leases before stopping:", n); } catch (err) { console.error("Could not release job leases:", err?.message || err); }
  process.exit(0);
};
process.on("SIGTERM", stop); process.on("SIGINT", stop);

// In-process scheduler (replaces the cron-driven run-watchlists.mjs used with Sites).
async function runScheduled() {
  const results = []; let last, previousQueued, stalled = 0;
  for (let call = 0; call < 300; call++) {
    const response = await worker.fetch(new Request("http://localhost/api/scheduled", { method: "POST", headers: { Authorization: "Bearer " + runToken }, body: "{}" }), env);
    last = await response.json();
    if (!response.ok || !Array.isArray(last.results)) throw new Error(last?.error || "Scheduler call failed.");
    results.push(...last.results);
    // Keep going while watchlists or evidence work remain, and stop if the evidence queue stops shrinking (e.g. repeated failures).
    const queued = last.evidence?.queued ?? 0;
    stalled = queued >= (previousQueued ?? Infinity) && !last.results.some(r => !r.error) ? stalled + 1 : 0;
    previousQueued = queued;
    // Only the watchlist work keeps this loop going: the evidence backlog (full texts, snapshots) is worked by its own queue, so a large backlog cannot hold up the next scheduled pull.
    if (!last.remaining || stalled >= 3) break;
  }
  console.log(JSON.stringify({ time: new Date().toISOString(), batches: results.length, failed: results.filter(r => r.error).length, remaining: last?.remaining || 0, evidence: last?.evidence }));
}
// Evidence backlog: full texts and snapshots are gathered in the background every couple of minutes, newest work for people first, until nothing is left
// (the hourly schedule alone cannot keep up with a large pull). It never runs at the same time as the schedule.
let evidenceRunning = false;
async function drainEvidence() {
  if (evidenceRunning || running) return;
  evidenceRunning = true;
  try {
    let previous = Infinity;
    for (let call = 0; call < 40; call++) {
      const response = await worker.fetch(new Request("http://localhost/api/evidence", { method: "POST", headers: { Authorization: "Bearer " + runToken }, body: "{}" }), env);
      if (!response.ok) break;
      const r = await response.json();
      if (r.paused) break;
      if (!r.queued || r.queued >= previous && !r.processed) break;
      previous = r.queued;
    }
  } catch (error) { console.error("Evidence queue:", error.message); }
  finally { evidenceRunning = false; }
}
// Process a bounded batch without running the PubMed schedule again.
let synchronyRunning = false;
async function tickSynchrony() {
  if (synchronyRunning) return;
  synchronyRunning = true;
  try {
    const response = await worker.fetch(new Request("http://localhost/api/synchrony-tick", {
      method: "POST", headers: { Authorization: "Bearer " + runToken }, body: "{}"
    }), env);
    if (!response.ok) console.error("Synchrony scheduler:", response.status);
  } catch (error) {
    console.error("Synchrony scheduler:", error.message);
  } finally {
    synchronyRunning = false;
  }
}
setTimeout(tickSynchrony,15000);
setInterval(tickSynchrony,60000);
async function runAutomationStage(stage) {
  const response = await worker.fetch(new Request("http://localhost/api/synchrony-stage", {
    method: "POST", headers: { Authorization: "Bearer " + runToken },
    body: JSON.stringify({ stage }),
  }), env);
  await response.body?.cancel();
  if (!response.ok) throw new Error("Synchrony " + stage + " failed (" + response.status + ").");
}
if (e.SYNCHRONY_SIDEQUEST === "1") {
  startSidequest(e, dataDir, () => runAutomationStage("exports"))
    .then(() => { env.SIDEQUEST_EXPORTS = true; })
    .catch(error => console.error("Sidequest startup failed:", error.message));
}
if (e.TEMPORAL_ADDRESS) {
  startTemporal(e, () => runAutomationStage("followups"), () => { env.TEMPORAL_FOLLOWUPS = false; })
    .then(() => { env.TEMPORAL_FOLLOWUPS = true; })
    .catch(error => console.error("Temporal startup failed:", error.message));
}
// Daily consistent backup of the SQLite store with an integrity check; the newest 14 are kept. Each backup is then opened as a copy and checked
// (checksum, integrity, object count), and the result is recorded for the Settings page, so a backup that cannot be restored is noticed.
async function testBackup(file) {
  const { readFileSync, existsSync } = await import("node:fs"), { DatabaseSync } = await import("node:sqlite"), { createHash } = await import("node:crypto");
  const at = new Date().toISOString();
  try {
    const expected = existsSync(file + ".sha256") ? readFileSync(file + ".sha256", "utf8").trim() : "", actual = createHash("sha256").update(readFileSync(file)).digest("hex");
    if (expected && expected !== actual) return { at, ok: false, reason: "checksum does not match" };
    const db = new DatabaseSync(file, { readOnly: true });
    try { const ok = Object.values(db.prepare("PRAGMA integrity_check").get())[0] === "ok", objects = db.prepare("SELECT COUNT(*) AS n FROM objects").get().n, state = db.prepare("SELECT COUNT(*) AS n FROM objects WHERE key = ?").get("bench.json").n;
      return { at, ok: ok && state === 1, objects, reason: ok ? (state === 1 ? "" : "the app data is missing from the backup") : "integrity check failed" }; }
    finally { db.close(); }
  } catch (error) { return { at, ok: false, reason: String(error.message || error).slice(0, 200) }; }
}
async function backupStatus(extra = {}) {
  const { readdirSync, statSync, existsSync } = await import("node:fs"), dir = dataDir + "/backups";
  const files = existsSync(dir) ? readdirSync(dir).filter(n => /^state-.*\.db$/.test(n)).sort().reverse().map(n => ({ name: n, bytes: statSync(dir + "/" + n).size, at: statSync(dir + "/" + n).mtime.toISOString() })) : [];
  const prev = await bucket.get("system/backup-status.json").then(r => r ? r.json() : {}).catch(() => ({}));
  const status = { ...prev, store: useSqlite ? "sqlite" : "files", dir, files: files.slice(0, 14), ...extra, updatedAt: new Date().toISOString() };
  await bucket.put("system/backup-status.json", JSON.stringify(status), { httpMetadata: { contentType: "application/json" } });
  return status;
}
async function backupDaily() {
  if (!useSqlite) { await backupStatus({ note: "File store: backups are made by deploy/enable-backups.sh into /var/backups/literasift." }).catch(() => {}); return; }
  const { readdirSync, unlinkSync } = await import("node:fs");
  const check = bucket.check();
  if (!check.ok) { console.error("SQLITE INTEGRITY CHECK FAILED"); await backupStatus({ last: { at: new Date().toISOString(), ok: false, reason: "integrity check of the live database failed" } }); return; }
  const done = bucket.backup(dataDir + "/backups/state-" + new Date(Date.now() + 19800000).toISOString().slice(0, 10) + ".db");
  const old = readdirSync(dataDir + "/backups").filter(n => /^state-.*\.db$/.test(n)).sort().slice(0, -14);
  for (const name of old) for (const f of [name, name + ".sha256"]) try { unlinkSync(dataDir + "/backups/" + f); } catch { /* already gone */ }
  console.log("Backup written: " + done.destination + " (" + done.bytes + " bytes, " + check.objects + " objects)");
  const test = await testBackup(done.destination);
  await backupStatus({ last: { at: new Date().toISOString(), ok: true, file: done.destination.split("/").pop(), bytes: done.bytes, sha256: done.sha256, objects: check.objects }, test });
  return done;
}
// The Settings page can ask for a backup now, or for the newest backup to be tested again.
env.BACKUP_NOW = async () => { await backupDaily(); return backupStatus(); };
env.BACKUP_TEST = async () => { const st = await backupStatus(); const f = (st.files || [])[0]; if (!f) return backupStatus({ test: { at: new Date().toISOString(), ok: false, reason: "no backup yet" } }); return backupStatus({ test: { ...(await testBackup(dataDir + "/backups/" + f.name)), file: f.name } }); };
// P2: restore the newest backup into an isolated temporary folder and check it (state, evidence hashes, signatures, issued packs, resumable jobs).
env.RESTORE_REHEARSAL = async () => { const report = await rehearseRestore({ dataDir, worker }); await env.BUCKET.put("system/restore-rehearsal.json", JSON.stringify(report), { httpMetadata: { contentType: "application/json" } }); return report; };
// 4.0 Stable: what the go-live check shows about the host (Node version, free disk under the data folder, memory, store). No paths or names leave the server.
env.HOST_INFO = async () => {
  const os = await import("node:os"), { statfs } = await import("node:fs/promises");
  let diskFreeBytes = null; try { const st = await statfs(dataDir); diskFreeBytes = Number(st.bavail) * Number(st.bsize); } catch { /* not available on this platform */ }
  return { node: process.version, diskFreeBytes, memFreeBytes: os.freemem(), memTotalBytes: os.totalmem(), uptimeS: Math.round(process.uptime()), store: useSqlite ? "sqlite" : "file" };
};
const leased = (name, fn) => () => (worker.leases?.run ? worker.leases.run(env, name, fn) : fn());
const backupLeased = leased("backup", () => backupDaily());
setTimeout(() => backupLeased().catch(err => console.error("Backup:", err.message)), 90000);
setInterval(() => backupLeased().catch(err => console.error("Backup:", err.message)), 24 * 3600000);
// Verify the whole audit chain every day and record the result, so tampering is noticed without anyone having to look.
async function verifyChainDaily() {
  const chain = await worker.verifyAuditChain(env);
  await env.BUCKET.put("audit2/verification.json", JSON.stringify({ at: new Date().toISOString(), by: "system:literasift", ok: chain.ok, checked: chain.entries_checked, reason: chain.reason }), { httpMetadata: { contentType: "application/json" } });
  await worker.audit(env, { by: "system", action: chain.ok ? "audit.verified" : "audit.verification_failed", detail: { checked: chain.entries_checked, reason: chain.reason } });
  if (chain.ok) console.log("Audit chain verified: " + chain.entries_checked + " entries"); else console.error("AUDIT CHAIN BROKEN at entry " + chain.first_broken_sequence + ": " + chain.reason);
}
const verifyLeased = leased("audit-verify", () => verifyChainDaily());
setTimeout(() => verifyLeased().catch(err => console.error("Audit verify:", err.message)), 60000);
setInterval(() => verifyLeased().catch(err => console.error("Audit verify:", err.message)), 24 * 3600000);
let mirroring = false;
const mirror = () => { if (mirroring) return; mirroring = true; leased("library-mirror", () => mirrorLibrary(worker, env, dataDir + "/library"))().then(n => typeof n === "number" && n && console.log("Library folders: copied " + n + " files")).catch(err => console.error("Library mirror:", err.message)).finally(() => { mirroring = false; }); };
setTimeout(mirror, 20000); setInterval(mirror, 15 * 60000);
// The full scheduler run (pulls, evidence, housekeeping) runs at least every SCHEDULE_MINUTES (60). In between, a quick check every few minutes starts it
// as soon as a client's start time has passed, so "pull at 09:30" happens by about 09:35, not at the next hourly tick.
const everyMs = Math.max(5, Number(e.SCHEDULE_MINUTES || 60)) * 60000, probeMs = Math.max(1, Number(e.SCHEDULE_PROBE_MINUTES || 5)) * 60000;
let running = false, runningSince = 0, lastFull = 0;
const tick = () => {
  // A run that has been going for over two hours is treated as stuck, so it cannot block every later scheduled pull until the server restarts.
  if (running && Date.now() - runningSince < 2 * 3600000) return;
  if (running) console.error("Scheduler: the previous run has been going for over two hours; starting a new one.");
  running = true; runningSince = Date.now(); lastFull = Date.now();
  const mine = runningSince;
  runScheduled().catch(err => console.error("Scheduler:", err.message)).finally(() => { if (runningSince === mine) running = false; mirror(); });
};
let discovering = false;
const probe = async () => {
  const busy = running && Date.now() - runningSince < 2 * 3600000;
  if (!busy && Date.now() - lastFull >= everyMs) return tick();
  try {
    const r = await worker.fetch(new Request("http://localhost/api/scheduled", { method: "POST", headers: { Authorization: "Bearer " + runToken }, body: JSON.stringify({ probe: true }) }), env);
    const d = await r.json(); if (!busy && r.ok && ((d.due || []).length || d.retry)) tick();
    // Continuous surveillance (feature flag): a short discovery pass on its own, without the full scheduled run. With Swift Search & Pull it also runs while a
    // scheduled pull is under way (both share one request limit), so a long pull cannot hold discovery up; without it, it waits for the pull as before.
    if (running && !d.swift) return;
    if (r.ok && d.continuous > 0 && !discovering) {
      discovering = true;
      try {
        const c = await worker.fetch(new Request("http://localhost/api/scheduled", { method: "POST", headers: { Authorization: "Bearer " + runToken }, body: JSON.stringify({ continuous: true }) }), env);
        const cd = await c.json().catch(() => ({})); if (cd.continuous?.added || cd.continuous?.errors?.length) console.log(JSON.stringify({ time: new Date().toISOString(), continuous: { checked: cd.continuous.checked, added: cd.continuous.added, errors: cd.continuous.errors.length } }));
      } finally { discovering = false; }
    }
  } catch (err) { console.error("Scheduler check:", err.message); }
};
setTimeout(tick, 120000); setInterval(probe, probeMs);
// Pulls cut off by a restart are picked up again about 20 seconds after the start, not at the first full scheduled run two minutes later.
setTimeout(() => worker.fetch(new Request("http://localhost/api/scheduled", { method: "POST", headers: { Authorization: "Bearer " + runToken }, body: JSON.stringify({ resume: true }) }), env)
  .then(r => r.json()).then(d => { if ((d.resumed || []).length) console.log(JSON.stringify({ time: new Date().toISOString(), resumedPulls: d.resumed.length })); })
  .catch(err => console.error("Resume after restart:", err.message)), Number(e.RESUME_AFTER_MS || 20000));
setTimeout(drainEvidence, 45000); setInterval(drainEvidence, Math.max(60, Number(e.EVIDENCE_SECONDS || 120)) * 1000);
// LiteraSift 4.0 agents: every 5 minutes, skipped while the PubMed schedule runs so a pull is never slowed. The worker runs only the agents
// that are due and only when the intel_agents flag is on; with the flag off the call returns at once.
let intelRunning = false;
async function tickIntel() {
  if (intelRunning || running) return;
  intelRunning = true;
  try {
    const response = await worker.fetch(new Request("http://localhost/api/v4/tick", { method: "POST", headers: { Authorization: "Bearer " + runToken, "Content-Type": "application/json" }, body: "{}" }), env);
    if (!response.ok) console.error("Intelligence agents:", response.status); else await response.body?.cancel();
  } catch (error) { console.error("Intelligence agents:", error.message); }
  finally { intelRunning = false; }
}
if (e.INTEL_AGENTS !== "off") { setTimeout(tickIntel, 180000); setInterval(tickIntel, Math.max(60, Number(e.INTEL_SECONDS || 300)) * 1000); }
