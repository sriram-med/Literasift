// LiteraSift 3.0 versioned API (release 3.0 Alpha): /api/v3/...
//
// Read-only, paginated, canonical views over the existing state. The legacy /api/state and every POST route are unchanged; the v3 routes
// are the data access layer that the 3.0 workspace screens are built on. Access rules are the existing ones (mayAccess, caseVisible),
// passed in by the worker so this module holds no second copy of them.
import { CONTRACT, CONTRACT_VERSION, ListQuery, REVIEW_STATES, Review, Article, recordRev } from "./models.js";
import { reviewState, nextStates, reviewIssues, lifecycleReport, readLifecycle, REVIEW_TRANSITIONS, CASE_TRANSITIONS } from "./lifecycle.js";

const DEFAULT_LIMIT = 50;
// Cursors are opaque to clients: "o" + the offset in base 36 (no Buffer, so the module also runs outside Node).
const encodeCursor = n => "o" + n.toString(36);
const decodeCursor = c => { const m = /^o([0-9a-z]{1,8})$/.exec(String(c)); const n = m ? parseInt(m[1], 36) : 0; return Number.isInteger(n) && n >= 0 ? n : 0; };

function ownerOf(a, s = reviewState(a)) {
  if (s === "qc_pending") return a.qc?.reviewer || "";
  if (s === "medical_review") return a.medicalReviewer || "";
  if (s === "closed") return "";
  return a.reviewer || "";
}
export function toReview(state, a) {
  const s = reviewState(a), clientId = (state.clients || []).find(c => c.name === a.portfolio)?.id;
  const d = a.disposition && typeof a.disposition === "object" && a.disposition.value ? a.disposition : null;
  return {
    id:String(a.id), articleId:String(a.pmid), client:String(a.portfolio || ""), ...(clientId ? { clientId } : {}), molecules:(a.molecules || []).map(String),
    state:s, legacyStatus:String(a.status || ""), ...(ownerOf(a, s) ? { owner:ownerOf(a, s) } : {}),
    ...(a.reviewer ? { screener:a.reviewer } : {}), ...(a.qc?.reviewer ? { qcReviewer:a.qc.reviewer } : {}), ...(a.medicalReviewer ? { medicalReviewer:a.medicalReviewer } : {}),
    ...(d && ["excluded", "aggregate_safety", "potential_icsr", "full_text_needed"].includes(d.value) ? { decision:{ value:d.value, ...(d.by ? { by:String(d.by) } : {}), ...(d.at ? { at:String(d.at) } : {}), ...(d.note || d.comment ? { note:String(d.note || d.comment).slice(0, 8000) } : {}) } } : {}),
    qcRounds:Number(a.qc?.rounds) || 0, ...(a.dueAt ? { dueAt:String(a.dueAt) } : {}),
    signed:Boolean((a.signatures || []).some(x => !x.superseded)), rev:recordRev(a),
  };
}
export function toArticle(id, x, links) {
  const full = x.fullTextKey ? "stored" : /not applicable/i.test(x.fullTextStatus || "") ? "not_applicable" : "missing";
  return {
    id:String(id), ...(/^\d+$/.test(String(id)) ? { pmid:String(id) } : {}), ...(x.doi ? { doi:String(x.doi) } : {}), title:String(x.title || ""), ...(x.journal ? { journal:String(x.journal) } : {}),
    ...(x.date ? { publicationDate:String(x.date) } : {}), source:String(x.source || "PubMed"), publicationTypes:(x.pubTypes || []).map(String),
    ...(x.retractionStatus ? { retraction:String(x.retractionStatus) } : {}), fullText:full, hasAbstract:Boolean(x.abstract || x.hasAbstract),
    clientIds:[...links.clients], molecules:[...links.molecules], reviewIds:[...links.reviews],
  };
}

function readQuery(url) {
  const raw = Object.fromEntries(url.searchParams), q = {};
  for (const k of ["cursor", "state", "client", "molecule", "owner", "q", "sort"]) if (raw[k]) q[k] = raw[k];
  if (raw.limit) q.limit = Number(raw.limit);
  return ListQuery.parse(q);
}
function page(items, q) {
  const start = q.cursor ? decodeCursor(q.cursor) : 0, limit = q.limit || DEFAULT_LIMIT, slice = items.slice(start, start + limit);
  return { items:slice, total:items.length, ...(start + limit < items.length ? { nextCursor:encodeCursor(start + limit) } : {}) };
}

// Stable orders, each ending on the id, so cursors stay valid while a list is read.
const cmp = (x, y) => x < y ? -1 : x > y ? 1 : 0;
const SORTS = {
  due:(x, y) => cmp(x.dueAt || "9999", y.dueAt || "9999") || cmp(x.id, y.id),
  newest:(x, y) => cmp(y.added || "", x.added || "") || cmp(Number(y.articleId) || 0, Number(x.articleId) || 0) || cmp(x.id, y.id),
  oldest:(x, y) => cmp(x.added || "9999", y.added || "9999") || cmp(Number(x.articleId) || 0, Number(y.articleId) || 0) || cmp(x.id, y.id),
  title:(x, y) => cmp(x.title.toLowerCase(), y.title.toLowerCase()) || cmp(x.id, y.id),
};

// ctx: { state, viewer, email, manager, mayAccess, caseVisible, rolesIn, flagOn, json, bucket }
export async function v3Api(request, path, ctx) {
  const { state, viewer, manager, json } = ctx;
  if (!ctx.flagOn(state, "v3_api")) return json({ error:"The 3.0 API is switched off (feature flag v3_api)." }, 403);
  if (request.method !== "GET") return json({ error:"The 3.0 API is read-only in this release." }, 405);
  const url = new URL(request.url);
  const headers = { "X-LiteraSift-Contract":CONTRACT_VERSION };
  const out = (data, status = 200) => { const r = json({ contract:CONTRACT_VERSION, ...data }, status); for (const [k, v] of Object.entries(headers)) r.headers.set(k, v); return r; };
  try {
    if (path === "/api/v3/contract") return out({ ...CONTRACT, transitions:{ review:REVIEW_TRANSITIONS, case:CASE_TRANSITIONS } });

    if (path === "/api/v3/reviews" || path === "/api/v3/board") {
      const q = readQuery(url), needle = (q.q || "").toLowerCase(), board = path === "/api/v3/board";
      const list = [];
      for (const a of state.assignments || []) {
        if (a.archived || !ctx.mayAccess(state, viewer, a)) continue;
        if (q.client && a.portfolio !== q.client && (state.clients || []).find(c => c.id === q.client)?.name !== a.portfolio) continue;
        if (q.molecule && !(a.molecules || []).includes(q.molecule)) continue;
        const r = toReview(state, a);
        if (q.state && r.state !== q.state) continue;
        if (q.owner && r.owner !== q.owner) continue;
        const art = state.articles?.[a.pmid] || {};
        if (needle && !(String(a.pmid).includes(needle) || String(art.title || "").toLowerCase().includes(needle))) continue;
        // List rows also carry what a table shows (title, journal, publication date, when it was added), outside the canonical Review.
        list.push({ ...r, title:String(art.title || "").slice(0, 400), ...(art.journal ? { journal:String(art.journal).slice(0, 200) } : {}), ...(art.date ? { published:String(art.date) } : {}), ...(a.ird || art.pullAt || a.createdAt ? { added:String(a.ird || art.pullAt || a.createdAt) } : {}) });
      }
      list.sort(SORTS[q.sort || "due"]);
      const counts = Object.fromEntries(REVIEW_STATES.map(s => [s, 0])); for (const r of list) counts[r.state]++;
      if (board) {
        // Kanban: one column per lifecycle state with its count and its first cards (limit per column, default 25).
        const per = q.limit ? Math.min(q.limit, 100) : 25, columns = REVIEW_STATES.map(s => ({ state:s, total:counts[s], items:[] }));
        const byState = Object.fromEntries(columns.map(c => [c.state, c]));
        for (const r of list) { const c = byState[r.state]; if (c.items.length < per) c.items.push(r); }
        return out({ columns, total:list.length });
      }
      return out({ ...page(list, q), counts });
    }

    if (path.startsWith("/api/v3/reviews/")) {
      const id = decodeURIComponent(path.slice("/api/v3/reviews/".length));
      const a = (state.assignments || []).find(x => String(x.id) === id);
      if (!a || !ctx.mayAccess(state, viewer, a)) return out({ error:"Review unavailable." }, 404);
      const r = Review.parse(toReview(state, a));
      const roles = ctx.rolesIn(state, ctx.email, a.portfolio), role = manager ? "manager" : roles.has("medical_reviewer") ? "medical_reviewer" : roles.has("qc") ? "qc" : "screener";
      const events = ctx.bucket ? await readLifecycle(ctx.bucket, { days:Math.min(90, Number(url.searchParams.get("days")) || 30), entityId:id, limit:200 }) : [];
      return out({ review:r, issues:reviewIssues(a), next:nextStates("review", r.state, role, r.owner === ctx.email), events,
        history:(a.history || []).slice(-50).map(h => ({ at:h.at || "", by:h.by || "", status:h.status || "", note:String(h.note || "").slice(0, 500) })) });
    }

    if (path === "/api/v3/articles") {
      const q = readQuery(url), needle = (q.q || "").toLowerCase(), links = new Map();
      const link = (pmid, kind, value) => { if (!links.has(pmid)) links.set(pmid, { clients:new Set(), molecules:new Set(), reviews:new Set() }); if (value) links.get(pmid)[kind].add(String(value)); };
      const clientIdOf = name => (state.clients || []).find(c => c.name === name)?.id || "";
      for (const a of state.assignments || []) {
        if (a.archived || !ctx.mayAccess(state, viewer, a)) continue;
        link(a.pmid, "reviews", a.id); link(a.pmid, "clients", clientIdOf(a.portfolio)); for (const m of a.molecules || []) link(a.pmid, "molecules", m);
      }
      for (const c of state.cases || []) if (c.pmid && ctx.caseVisible(state, viewer, c)) link(c.pmid, "clients", clientIdOf(c.portfolio));
      if (manager) for (const id of Object.keys(state.articles || {})) link(id, "reviews", null);
      const list = [];
      for (const [id, l] of links) {
        const x = state.articles?.[id]; if (!x) continue;
        if (q.client && !l.clients.has(q.client)) continue;
        if (q.molecule && !l.molecules.has(q.molecule)) continue;
        if (needle && !(String(id).includes(needle) || String(x.title || "").toLowerCase().includes(needle) || String(x.doi || "").toLowerCase().includes(needle))) continue;
        list.push(toArticle(id, x, l));
      }
      list.sort((x, y) => (y.pmid ? Number(y.pmid) : 0) - (x.pmid ? Number(x.pmid) : 0) || (x.id < y.id ? -1 : 1));
      const res = page(list, q);
      for (const item of res.items) Article.parse(item);
      return out(res);
    }

    if (path === "/api/v3/lifecycle-check") {
      if (!manager) return out({ error:"Managers only." }, 403);
      const days = Math.min(90, Number(url.searchParams.get("days")) || 7);
      const events = ctx.bucket ? await readLifecycle(ctx.bucket, { days, limit:20000 }) : [];
      const unexpected = events.filter(e => !e.legal);
      const byKind = {}; for (const e of events) byKind[e.kind] = (byKind[e.kind] || 0) + 1;
      return out({ ...lifecycleReport(state), events:{ days, total:events.length, byKind, unexpected:unexpected.slice(0, 200) } });
    }

    if (path === "/api/v3/events") {
      if (!manager) return out({ error:"Managers only." }, 403);
      const days = Math.min(90, Number(url.searchParams.get("days")) || 1), entity = url.searchParams.get("entity") || "";
      const events = ctx.bucket ? await readLifecycle(ctx.bucket, { days, limit:5000 }) : [];
      return out({ days, events:entity ? events.filter(e => e.entity === entity) : events });
    }
    return out({ error:"Unknown 3.0 route." }, 404);
  } catch (error) {
    return out({ error:error.message, ...(error.issues ? { issues:error.issues } : {}) }, error.status || 500);
  }
}
