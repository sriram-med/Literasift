// LiteraSift 4.0 Alpha: document intelligence (Module D, items 23-30).
//
// The 3.0 parser (parseJats in worker/index.js) keeps sections, tables and figures. This module reads the same stored JATS XML again and keeps
// what that parser drops: footnotes, the reference list, supplementary files, citation markers inside sentences, table header structure
// (header rows and spanning cells), and the character position of every sentence. It also says how far the document can be trusted
// (document confidence) and which language it is in. Pure and deterministic: no network, no model, nothing is downloaded or invented.
// A value the document does not contain is reported as missing, never filled in.

export const DOC_INTEL_VERSION = "doc-intel/1";

// ---- a small XML tree reader (the worker ships without dependencies). Text offsets are kept so evidence can point at characters. ----
const ENTITIES = { amp:"&", lt:"<", gt:">", quot:'"', apos:"'", nbsp:" " };
export function decodeXml(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e.toLowerCase()] ?? m);
}
export function parseXml(xml) {
  const root = { tag:"#root", attrs:{}, children:[] }, stack = [root];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<(\/?)([A-Za-z_][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g;
  for (const m of String(xml || "").matchAll(re)) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.children.push({ text:m[1] });
    else if (m[6] !== undefined) top.children.push({ text:decodeXml(m[6]) });
    else if (m[3]) {
      if (m[2]) { const at = stack.map(n => n.tag).lastIndexOf(m[3]); if (at > 0) stack.length = at; }
      else {
        const attrs = {}; for (const a of m[4].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = decodeXml(a[2] ?? a[3]);
        const node = { tag:m[3], attrs, children:[] }; top.children.push(node); if (!m[5]) stack.push(node);
      }
    }
  }
  return root;
}
const all = (n, tag, out = []) => { for (const c of n?.children || []) if (c.tag) { if (c.tag === tag) out.push(c); all(c, tag, out); } return out; };
const first = (n, tag) => all(n, tag)[0] || null;
const kids = (n, tag) => (n?.children || []).filter(c => c.tag === tag);
const squash = t => String(t || "").replace(/\s+/g, " ").trim();
// Text of a node. Citation markers (<xref ref-type="bibr">) are kept as "[ref:id]" tokens so the citation context survives; other xrefs keep their label.
function textOf(n, opts = {}) {
  if (!n) return "";
  if (n.text !== undefined) return n.text;
  if (n.tag === "xref") { const label = n.children.map(c => textOf(c, opts)).join(""); return n.attrs["ref-type"] === "bibr" && opts.markers ? "[ref:" + (n.attrs.rid || "") + "]" : label; }
  if (n.tag === "table-wrap" || n.tag === "fig" || n.tag === "supplementary-material" || (n.tag === "fn-group" && opts.skipNotes)) return "";
  return n.children.map(c => textOf(c, opts)).join(n.tag === "p" || n.tag === "title" ? "" : "");
}

// ---- sentences with offsets ----
const ABBREV = /\b(?:et al|e\.g|i\.e|vs|Dr|Mr|Mrs|Ms|Fig|Figs|Ref|No|approx|ca|cf|resp|mg|kg|ml)\.$/i;
export function splitSentences(text) {
  const out = [], t = String(text || ""); let start = 0;
  const re = /[.!?](?=\s+[A-Z0-9(\["'])|[.!?]$/g; let m;
  while ((m = re.exec(t))) {
    const end = m.index + 1, piece = t.slice(start, end);
    if (ABBREV.test(piece.trimEnd()) || /\d\.$/.test(piece) && /^\s*\d/.test(t.slice(end))) continue;
    if (piece.trim()) out.push({ text:piece.trim(), start:start + (piece.length - piece.trimStart().length), end });
    start = end;
  }
  if (t.slice(start).trim()) { const piece = t.slice(start); out.push({ text:piece.trim(), start:start + (piece.length - piece.trimStart().length), end:t.length }); }
  return out;
}

// ---- citation context: is a sentence about this article's own patient, or about a case reported elsewhere? ----
// Signals of an earlier publication: a reference marker, "et al.", "has been reported", "previously described", a year in brackets.
const CITED_RE = /\[ref:[^\]]*\]|\bet al\.?|\b(?:has|have) (?:previously )?been (?:reported|described|published|documented)\b|\bpreviously (?:reported|described|published)\b|\breported (?:by|in) \w+|\bin (?:a|one|another) (?:previous|prior|earlier) (?:report|case|study)\b|\bliterature (?:review|search)\b|\(\s*(?:[A-Z][A-Za-z'\-]+(?: (?:and|&) [A-Z][A-Za-z'\-]+)?,? )?(?:19|20)\d{2}[a-z]?\s*\)|\bprevious (?:reports?|cases?|studies)\b|\breview(?:ed)? of (?:the )?literature\b/i;
const OWN_RE = /\b(?:we (?:report|describe|present)|our patient|the (?:present|current) (?:case|patient)|this patient|in our case|here,? we|we herein)\b/i;
const BACKGROUND_SEC = /introduction|background|discussion|literature|review of|conclusion/i;
const CASE_SEC = /case|patient|presentation|report|clinical (?:description|history)|results?/i;
export function citationContext(sentence, sectionPath = "") {
  const s = String(sentence || ""), sec = String(sectionPath || "");
  const reasons = [];
  if (OWN_RE.test(s)) { reasons.push("names this article's own case"); return { context:"original", reasons }; }
  if (CITED_RE.test(s)) {
    if (/\[ref:/.test(s)) reasons.push("carries a reference marker"); else reasons.push("refers to an earlier publication");
    return { context:"cited", reasons };
  }
  if (CASE_SEC.test(sec) && !BACKGROUND_SEC.test(sec)) { reasons.push("in the case section"); return { context:"original", reasons }; }
  if (BACKGROUND_SEC.test(sec)) { reasons.push("in a background or discussion section"); return { context:"background", reasons }; }
  return { context:"unclear", reasons:["no marker either way"] };
}

// ---- language: a stop-word profile, enough to say "probably not English" and keep the original. Nothing is translated here. ----
const LANG_WORDS = {
  en:"the and of to in is was with for that on as by patient were this after which from",
  es:"el la de que y en los del se las por un una con para paciente fue tras",
  fr:"le la les de des et en du un une est dans pour par patient avec après",
  de:"der die das und in den von zu mit ist des im für dem nach eine patienten",
  it:"il la di che e in del della per con un una sono paziente dopo nel",
  pt:"o a de que e do da em um uma para com os paciente foi após",
  nl:"de het een en van in is op dat met voor patiënt werd na",
};
const LANG_SETS = Object.fromEntries(Object.entries(LANG_WORDS).map(([k, v]) => [k, new Set(v.split(" "))]));
export function detectLanguage(text) {
  const t = String(text || "");
  if (!t.trim()) return { language:"unknown", confidence:0, basis:"no text" };
  const scripts = [["zh", /[一-鿿]/g], ["ja", /[぀-ヿ]/g], ["ko", /[가-힯]/g], ["ru", /[Ѐ-ӿ]/g], ["ar", /[؀-ۿ]/g], ["el", /[Ͱ-Ͽ]/g]];
  for (const [lang, re] of scripts) { const n = (t.match(re) || []).length; if (n > Math.max(20, t.length * 0.2)) return { language:lang, confidence:0.9, basis:"script" }; }
  const words = t.toLowerCase().match(/[a-zà-öø-ÿ]+/g) || [];
  if (words.length < 8) return { language:"unknown", confidence:0, basis:"too little text" };
  const score = Object.fromEntries(Object.keys(LANG_SETS).map(k => [k, 0]));
  for (const w of words.slice(0, 4000)) for (const [k, set] of Object.entries(LANG_SETS)) if (set.has(w)) score[k]++;
  const ranked = Object.entries(score).sort((a, b) => b[1] - a[1]), [best, top] = ranked[0], second = ranked[1][1];
  if (!top) return { language:"unknown", confidence:0, basis:"no common words" };
  return { language:best, confidence:Math.round(Math.min(0.99, (top - second) / Math.max(1, top) + top / words.length) * 100) / 100, basis:"common words" };
}

// ---- tables with their header structure ----
// Each body cell keeps its row, column, the header text above it (all header rows, spans expanded) and the row's first cell (the row label).
export function tableGrid(wrap) {
  const label = squash(textOf(kids(wrap, "label")[0])), caption = squash(textOf(kids(wrap, "caption")[0], { skipNotes:true }));
  const footnotes = all(wrap, "table-wrap-foot").flatMap(f => all(f, "fn").length ? all(f, "fn").map(fn => ({ id:fn.attrs.id || "", text:squash(textOf(fn)) })) : [{ id:"", text:squash(textOf(f)) }]).filter(f => f.text);
  const expand = tr => {
    const out = [];
    for (const c of (tr.children || []).filter(c => c.tag === "th" || c.tag === "td")) {
      const span = Math.max(1, Math.min(50, Number(c.attrs.colspan) || 1)), text = squash(textOf(c));
      for (let i = 0; i < span; i++) out.push({ text, th:c.tag === "th", rowspan:Math.max(1, Number(c.attrs.rowspan) || 1) });
    }
    return out;
  };
  const head = all(wrap, "thead").flatMap(h => all(h, "tr")), bodyRows = all(wrap, "tbody").flatMap(b => all(b, "tr"));
  const rowsAll = all(wrap, "tr"), body = bodyRows.length ? bodyRows : rowsAll.filter(r => !head.includes(r));
  // Lay rows out on a grid, so a cell spanning down (rowspan) is repeated into the rows below it, in the header as in the body.
  const layout = trs => {
    const carry = [];
    return trs.map(tr => {
      const cells = expand(tr), row = []; let ci = 0;
      for (let col = 0; ci < cells.length || (carry[col] && carry[col].left > 0); col++) {
        if (carry[col] && carry[col].left > 0) { row.push({ ...carry[col].cell }); carry[col].left--; continue; }
        const c = cells[ci++]; if (!c) break; row.push(c); if (c.rowspan > 1) carry[col] = { cell:c, left:c.rowspan - 1 };
      }
      return row;
    });
  };
  let headTrs = head;
  // No <thead>: a first row made only of <th> cells is the header.
  if (!headTrs.length && body.length && expand(body[0]).every(c => c.th)) headTrs = [body.shift()];
  const headRows = layout(headTrs);
  const grid = layout(body).map(r => r.map(c => c.text)).filter(r => r.some(Boolean));
  const width = Math.max(0, ...grid.map(r => r.length), ...headRows.map(r => r.length));
  const headerOf = col => headRows.map(r => r[col]?.text || "").filter((t, i, a) => t && a.indexOf(t) === i).join(" › ");
  const headers = Array.from({ length:width }, (_, c) => headerOf(c));
  const cells = [];
  grid.forEach((r, ri) => r.forEach((text, ci) => { if (text) cells.push({ row:ri, col:ci, text, header:headers[ci] || "", rowLabel:ci ? r[0] || "" : "" }); }));
  const ragged = grid.filter(r => r.length !== width).length;
  return { id:wrap.attrs.id || "", label, caption, headers, rows:grid, cells, footnotes, quality:{ headerRows:headRows.length, rows:grid.length, columns:width, raggedRows:ragged } };
}

// ---- the whole structure ----
// Returns sections (with paragraphs and sentences, each sentence with its offsets inside the section text), footnotes, references,
// supplementary files, tables (grid form), figures, and the citation context of every sentence.
export function parseStructure(xml) {
  const tree = parseXml(xml), article = first(tree, "article");
  if (!article) return null;
  const front = first(article, "front"), meta = first(front, "article-meta");
  const lang = article.attrs["xml:lang"] || "";
  const sections = [], push = (path, level, paragraphs) => {
    let cursor = 0; const paras = [];
    for (const raw of paragraphs) {
      const text = squash(raw); if (!text) continue;
      const sentences = splitSentences(text).map(s => ({ ...s, start:s.start + cursor, end:s.end + cursor, ...citationContext(s.text, path) }));
      paras.push({ text, start:cursor, end:cursor + text.length, sentences }); cursor += text.length + 1;
    }
    if (paras.length || path) sections.push({ path, level, paragraphs:paras });
  };
  const walk = (node, level, trail) => {
    const title = squash(textOf(kids(node, "title")[0])), path = [...trail, title].filter(Boolean);
    push(path.join(" > ") || "Body", level, kids(node, "p").map(p => textOf(p, { markers:true, skipNotes:true })));
    for (const sub of kids(node, "sec")) walk(sub, level + 1, path);
  };
  const abstract = first(article, "abstract");
  if (abstract) {
    const own = kids(abstract, "p"); if (own.length) push("Abstract", 0, own.map(p => textOf(p, { markers:true })));
    for (const s of kids(abstract, "sec")) walk(s, 1, ["Abstract"]);
  }
  const body = first(article, "body");
  if (body) { const loose = kids(body, "p"); if (loose.length) push("Body", 0, loose.map(p => textOf(p, { markers:true, skipNotes:true }))); for (const s of kids(body, "sec")) walk(s, 1, []); }
  const back = first(article, "back");
  const footnotes = [...all(article, "fn")].filter(fn => !all(article, "table-wrap-foot").some(f => all(f, "fn").includes(fn)))
    .map(fn => ({ id:fn.attrs.id || "", type:fn.attrs["fn-type"] || "", text:squash(textOf(fn)) })).filter(f => f.text);
  const references = all(back || article, "ref").map((r, i) => {
    const ids = Object.fromEntries(all(r, "pub-id").map(p => [p.attrs["pub-id-type"] || "id", squash(textOf(p))]));
    const year = squash(textOf(first(r, "year"))), title = squash(textOf(first(r, "article-title"))), source = squash(textOf(first(r, "source")));
    const authors = all(r, "name").map(n => squash(textOf(first(n, "surname")))).filter(Boolean).slice(0, 6);
    return { id:r.attrs.id || "ref" + (i + 1), label:squash(textOf(kids(r, "label")[0])), authors, year, title, source, pmid:ids.pmid || "", doi:ids.doi || "", text:squash(textOf(r)).slice(0, 600) };
  });
  const supplementary = all(article, "supplementary-material").map(s => {
    const media = first(s, "media") || s, href = media.attrs["xlink:href"] || s.attrs["xlink:href"] || "";
    return { id:s.attrs.id || "", label:squash(textOf(kids(s, "label")[0])), caption:squash(textOf(kids(s, "caption")[0])), href, mimetype:[media.attrs.mimetype, media.attrs["mime-subtype"]].filter(Boolean).join("/"), downloaded:false };
  });
  const tables = all(article, "table-wrap").map(tableGrid);
  const figures = all(article, "fig").map(f => ({ id:f.attrs.id || "", label:squash(textOf(kids(f, "label")[0])), caption:squash(textOf(kids(f, "caption")[0])) }));
  const title = squash(textOf(first(meta || article, "article-title")));
  const ids = Object.fromEntries(all(meta, "article-id").map(a => [a.attrs["pub-id-type"] || "id", squash(textOf(a))]));
  // Citation markers resolved to the reference they point at.
  const refById = new Map(references.map(r => [r.id, r]));
  for (const s of sections) for (const p of s.paragraphs) for (const sen of p.sentences) {
    const rids = [...sen.text.matchAll(/\[ref:([^\]]*)\]/g)].flatMap(m => m[1].split(/\s+/)).filter(Boolean);
    sen.cites = rids.map(id => ({ id, pmid:refById.get(id)?.pmid || "", label:refById.get(id)?.label || "" }));
    sen.text = sen.text.replace(/\s*\[ref:[^\]]*\]/g, "").trim();
  }
  return { version:DOC_INTEL_VERSION, title, ids, declaredLanguage:lang, sections, footnotes, references, supplementary, tables, figures };
}

// Evidence units with positions: one per sentence and one per table cell. Each unit names its document, section, paragraph, offsets
// (characters inside the section text), table row and column, and its citation context.
export function evidenceUnits(structure, docId = "") {
  if (!structure) return [];
  const units = []; let n = 0;
  structure.sections.forEach((s, si) => s.paragraphs.forEach((p, pi) => p.sentences.forEach(sen => units.push({
    id:"d" + (++n), doc:docId, section:s.path, sectionIndex:si, paragraph:pi, start:sen.start, end:sen.end, text:sen.text, context:sen.context, contextReasons:sen.reasons, cites:sen.cites || [] }))));
  structure.tables.forEach((t, ti) => t.cells.forEach(c => units.push({ id:"d" + (++n), doc:docId, section:(t.label || "Table " + (ti + 1)) + (t.caption ? ": " + t.caption : ""), table:t.id || "t" + ti, row:c.row, col:c.col, header:c.header, rowLabel:c.rowLabel, text:c.text, context:"original", contextReasons:["table cell"], cites:[] })));
  return units;
}

// ---- document confidence: what limits how far the extraction can be relied on. Each problem is named; nothing is repaired or guessed. ----
// input: { structure, format: "xml"|"pdf"|"text"|"none", textLayerUsable, ocr, pages, abstract, plainLength, expectedPages }
export function documentConfidence(input = {}) {
  const issues = [], add = (code, severity, text) => issues.push({ code, severity, text });
  const st = input.structure, format = input.format || (st ? "xml" : "none");
  if (format === "none") add("no_full_text", "major", "Only the citation and abstract are available; the full text was not retrieved.");
  if (!String(input.abstract || "").trim()) add("no_abstract", format === "none" ? "major" : "minor", "The record has no abstract.");
  if (format === "pdf" && input.textLayerUsable === false) add("no_text_layer", "major", "The PDF has no usable text layer; text came from OCR or is missing.");
  if (input.ocr) add("ocr_text", "minor", "Text was read by OCR, so characters, numbers and units can be wrong.");
  if (input.expectedPages && input.pages && input.pages < input.expectedPages) add("missing_pages", "major", "The document has " + input.pages + " of " + input.expectedPages + " expected pages.");
  if (st) {
    const sentences = st.sections.reduce((k, s) => k + s.paragraphs.reduce((j, p) => j + p.sentences.length, 0), 0);
    const bodySections = st.sections.filter(s => !/^Abstract/.test(s.path));
    if (!bodySections.length) add("no_body", "major", "The XML has no body text, only front matter or an abstract.");
    else if (sentences < 15) add("short_text", "minor", "The body has only " + sentences + " sentences; parts may be missing.");
    for (const t of st.tables) {
      if (!t.headers.some(Boolean)) add("table_no_header", "minor", (t.label || "A table") + " has no header row, so columns cannot be named.");
      if (t.quality.raggedRows) add("table_ragged", "minor", (t.label || "A table") + " has " + t.quality.raggedRows + " row(s) with a different number of cells; row and column links may be off.");
    }
    if (st.supplementary.length) add("supplement_unread", "info", st.supplementary.length + " supplementary file(s) are listed and not read.");
  } else if (format === "text" || format === "pdf") {
    if ((input.plainLength || 0) < 1500) add("short_text", "minor", "The extracted text is short (" + (input.plainLength || 0) + " characters).");
  }
  const lang = input.language || (st ? detectLanguage(st.sections.flatMap(s => s.paragraphs.map(p => p.text)).join(" ").slice(0, 20000)) : null);
  if (lang && lang.language !== "en" && lang.language !== "unknown") add("not_english", "minor", "The text appears to be in another language (" + lang.language + "). Keep the original beside any translation.");
  const weight = { major:0.3, minor:0.08, info:0 };
  const score = Math.max(0.05, Math.round((1 - issues.reduce((k, i) => k + weight[i.severity], 0)) * 100) / 100);
  return { score, level:score >= 0.8 ? "high" : score >= 0.5 ? "medium" : "low", issues, language:lang };
}

// One call for an article: structure, units, confidence and a short summary. xml may be null (abstract-only).
export function analyseDocument({ xml = null, format = xml ? "xml" : "none", abstract = "", textLayerUsable = true, ocr = false, plainLength = 0, docId = "" } = {}) {
  const structure = xml ? parseStructure(xml) : null;
  const units = evidenceUnits(structure, docId);
  const confidence = documentConfidence({ structure, format, abstract, textLayerUsable, ocr, plainLength, language:structure ? null : detectLanguage(abstract) });
  const byContext = units.reduce((m, u) => (m[u.context] = (m[u.context] || 0) + 1, m), {});
  return {
    version:DOC_INTEL_VERSION, structure, units, confidence,
    summary:{ sections:structure?.sections.length || 0, sentences:units.filter(u => u.table === undefined).length, tableCells:units.filter(u => u.table !== undefined).length,
      tables:structure?.tables.length || 0, footnotes:structure?.footnotes.length || 0, references:structure?.references.length || 0, supplementary:structure?.supplementary.length || 0, contexts:byContext },
  };
}
