// LiteraSift 3.0 canonical data models and the versioned API contract (release 3.0 Alpha).
//
// The operational state keeps its existing shape (one document, legacy field names). These models are the canonical *read* shape that the
// v3 API serves and that new code is written against. Every model has an adapter from the stored record, so nothing is migrated and old
// records keep working: the adapter is the backward-compatible data access layer.
//
// Validation is a small dependency-free schema builder (the worker ships without a build step, so Zod is not bundled; the API mirrors it).

export const CONTRACT_VERSION = "3.0.0-beta.1";

// ---- schema builder ----
const fail = (path, msg) => ({ ok:false, errors:[{ path:path || "(root)", message:msg }] });
const pass = value => ({ ok:true, value, errors:[] });
function schema(check, meta = {}) {
  const s = {
    kind:meta.kind || "any", meta,
    check,
    optional() { return schema((v, p) => v === undefined || v === null ? pass(v ?? null) : check(v, p), { ...meta, optional:true }); },
    describe(text) { return schema(check, { ...meta, description:text }); },
    parse(v) { const r = check(v, ""); if (!r.ok) { const e = new Error("Invalid " + (meta.name || meta.kind || "value") + ": " + r.errors.map(x => x.path + " " + x.message).join("; ")); e.issues = r.errors; e.status = 400; throw e; } return r.value; },
    safeParse(v) { return check(v, ""); },
  };
  return s;
}
export const z = {
  string({ max = 100000, min = 0, pattern = null } = {}) {
    return schema((v, p) => typeof v !== "string" ? fail(p, "must be text") : v.length < min ? fail(p, "is too short") : v.length > max ? fail(p, "is longer than " + max) : pattern && !pattern.test(v) ? fail(p, "has the wrong format") : pass(v), { kind:"string", max, min, pattern:pattern ? String(pattern) : null });
  },
  number({ min = -Infinity, max = Infinity, int = false } = {}) {
    return schema((v, p) => typeof v !== "number" || !Number.isFinite(v) ? fail(p, "must be a number") : int && !Number.isInteger(v) ? fail(p, "must be a whole number") : v < min || v > max ? fail(p, "is out of range") : pass(v), { kind:"number", min, max, int });
  },
  boolean() { return schema((v, p) => typeof v === "boolean" ? pass(v) : fail(p, "must be true or false"), { kind:"boolean" }); },
  enum(values) { const set = new Set(values); return schema((v, p) => set.has(v) ? pass(v) : fail(p, "must be one of " + values.join(", ")), { kind:"enum", values }); },
  date() { return schema((v, p) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) && !Number.isNaN(Date.parse(v.slice(0, 10))) ? pass(v) : fail(p, "must be an ISO date"), { kind:"date" }); },
  array(item, { max = 100000 } = {}) {
    return schema((v, p) => {
      if (!Array.isArray(v)) return fail(p, "must be a list");
      if (v.length > max) return fail(p, "has more than " + max + " items");
      const out = [], errors = [];
      v.forEach((x, i) => { const r = item.check(x, p + "[" + i + "]"); if (r.ok) out.push(r.value); else errors.push(...r.errors); });
      return errors.length ? { ok:false, errors } : pass(out);
    }, { kind:"array", item:item.meta, max });
  },
  object(shape, { name = "", strict = false } = {}) {
    return schema((v, p) => {
      if (!v || typeof v !== "object" || Array.isArray(v)) return fail(p, "must be an object");
      const out = {}, errors = [];
      for (const [k, s] of Object.entries(shape)) {
        const r = s.check(v[k], p ? p + "." + k : k);
        if (r.ok) { if (r.value !== undefined) out[k] = r.value; } else errors.push(...r.errors);
      }
      if (strict) for (const k of Object.keys(v)) if (!(k in shape)) errors.push({ path:p ? p + "." + k : k, message:"is not a known field" });
      return errors.length ? { ok:false, errors } : pass(out);
    }, { kind:"object", name, fields:Object.fromEntries(Object.entries(shape).map(([k, s]) => [k, s.meta])) });
  },
};
// The JSON description of a schema, published in the contract so other systems can validate the same way.
export const describeSchema = s => s.meta;

// ---- canonical enumerations ----
export const REVIEW_STATES = ["unallocated", "screening", "full_text_needed", "qc_pending", "qc_returned", "medical_review", "closed"];
export const CASE_STATES = ["draft", "qc", "medical_review", "approved", "closed"];
export const DISPOSITIONS = ["excluded", "aggregate_safety", "potential_icsr", "full_text_needed"];
export const ROLES = ["manager", "screener", "qc", "medical_reviewer", "viewer"];

// ---- canonical models ----
const id = z.string({ min:1, max:200 });
const email = z.string({ max:320 });
export const Molecule = z.object({
  id, name:z.string({ min:1, max:300 }), clientId:z.string({ max:200 }).optional(), client:z.string({ max:200 }), synonyms:z.array(z.string({ max:300 }), { max:500 }),
  automaticPull:z.boolean(),
}, { name:"Molecule" });
export const Client = z.object({ id, name:z.string({ min:1, max:200 }), moleculeCount:z.number({ min:0, int:true }), paused:z.boolean() }, { name:"Client" });
export const Article = z.object({
  id, pmid:z.string({ max:40 }).optional(), doi:z.string({ max:300 }).optional(), title:z.string({ max:4000 }), journal:z.string({ max:1000 }).optional(),
  publicationDate:z.string({ max:40 }).optional(), source:z.string({ max:120 }), publicationTypes:z.array(z.string({ max:200 }), { max:100 }),
  retraction:z.string({ max:200 }).optional(), fullText:z.enum(["stored", "missing", "not_applicable"]), hasAbstract:z.boolean(),
  clientIds:z.array(z.string({ max:200 }), { max:1000 }), molecules:z.array(z.string({ max:300 }), { max:1000 }), reviewIds:z.array(z.string({ max:200 }), { max:1000 }),
}, { name:"Article" });
export const Decision = z.object({ value:z.enum(DISPOSITIONS), by:email.optional(), at:z.string({ max:40 }).optional(), note:z.string({ max:8000 }).optional() }, { name:"Decision" });
export const Review = z.object({
  id, articleId:z.string({ min:1, max:200 }), client:z.string({ max:200 }), clientId:z.string({ max:200 }).optional(), molecules:z.array(z.string({ max:300 }), { max:1000 }),
  state:z.enum(REVIEW_STATES), legacyStatus:z.string({ max:60 }), owner:email.optional(),
  screener:email.optional(), qcReviewer:email.optional(), medicalReviewer:email.optional(),
  decision:Decision.optional(), qcRounds:z.number({ min:0, int:true }), dueAt:z.string({ max:40 }).optional(), signed:z.boolean(), rev:z.string({ min:8, max:64 }),
}, { name:"Review" });
export const CaseRecord = z.object({
  id, number:z.string({ max:80 }), articleId:z.string({ max:200 }).optional(), client:z.string({ max:200 }), state:z.enum(CASE_STATES), legacyStatus:z.string({ max:80 }),
  assignee:email.optional(), locked:z.boolean(), rev:z.string({ min:8, max:64 }),
}, { name:"Case" });
export const Evidence = z.object({ articleId:id, kind:z.enum(["full_text", "citation_xml", "snapshot"]), key:z.string({ max:500 }), origin:z.string({ max:500 }).optional(), sha256:z.string({ max:64 }).optional() }, { name:"Evidence" });
export const LifecycleEvent = z.object({
  id, at:z.string({ max:40 }), entity:z.enum(["review", "case"]), entityId:id, from:z.string({ max:40 }), to:z.string({ max:40 }), legal:z.boolean(),
  kind:z.enum(["created", "transition", "reopen", "removed", "unexpected"]), actor:z.string({ max:320 }), via:z.string({ max:120 }),
}, { name:"LifecycleEvent" });

// Query parameters of the paginated v3 lists.
export const ListQuery = z.object({
  limit:z.number({ min:1, max:500, int:true }).optional(), cursor:z.string({ max:200 }).optional(), state:z.enum(REVIEW_STATES).optional(),
  client:z.string({ max:200 }).optional(), molecule:z.string({ max:300 }).optional(), owner:z.string({ max:320 }).optional(), q:z.string({ max:200 }).optional(),
  sort:z.enum(["due", "newest", "oldest", "title"]).optional(),
}, { name:"ListQuery" });

// ---- revision fingerprint for conflict detection ----
// A short, stable fingerprint of a stored record. A client that saw revision R and saves with rev=R gets a conflict if anyone changed
// the record since. FNV-1a over canonical JSON: fast, synchronous, and enough to detect change (it is not a security hash).
const sortKeys = v => Array.isArray(v) ? v.map(sortKeys) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sortKeys(v[k])])) : v;
export function recordRev(record) {
  const text = JSON.stringify(sortKeys(record ?? null));
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619) >>> 0; h2 = Math.imul(h2 ^ c, 2246822519) >>> 0; }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

export const CONTRACT = {
  version:CONTRACT_VERSION,
  models:Object.fromEntries([Molecule, Client, Article, Decision, Review, CaseRecord, Evidence, LifecycleEvent, ListQuery].map(s => [s.meta.name, describeSchema(s)])),
  enums:{ REVIEW_STATES, CASE_STATES, DISPOSITIONS, ROLES },
};
