// NCBI request controller (search engine overhaul, Module B 16).
//
// One controller per process. Every E-utilities call in the app goes through it, so the pacing, the back-off after HTTP 429 / 503 and the circuit
// breaker are shared by the scheduled pull, Pull now, continuous surveillance, the overlap sweep and every diagnostic tool. On the VPS all of these
// run inside the one Node process that hosts worker/index.js (the compose "scheduler" service only calls that process over HTTP), so a process-level
// controller is the shared one.
//
// NCBI policy (E-utilities usage guidelines): at most 3 requests per second without an API key, 10 with one; identify the tool and an e-mail;
// use HTTP POST when a request carries a long term or many UIDs.

export const NCBI_LIMITS = { withoutKey:3, withKey:10 };
// Above this many characters a term (or an id list) is sent as a POST body instead of in the URL.
export const POST_ABOVE = 1800;

// "Retry-After: 30" or an HTTP date, to milliseconds from now (capped at 10 minutes). Unknown values give 0.
export function parseRetryAfter(value, now = Date.now()) {
  const v = String(value ?? "").trim(); if (!v) return 0;
  if (/^\d+(\.\d+)?$/.test(v)) return Math.min(600000, Math.round(Number(v) * 1000));
  const t = Date.parse(v); return Number.isFinite(t) ? Math.max(0, Math.min(600000, t - now)) : 0;
}

// Errors the controller raises carry the HTTP status and any Retry-After, so the retry loop can honour them.
export class NcbiError extends Error {
  constructor(message, { status = 0, retryAfterMs = 0, retryable = false, circuit = false } = {}) {
    super(message); this.name = "NcbiError"; this.status = status; this.retryAfterMs = retryAfterMs; this.retryable = retryable; this.circuit = circuit;
  }
}

export function minGapMs(env = {}) {
  if (env.NCBI_GAP_MS !== undefined && env.NCBI_GAP_MS !== "") return Math.max(0, Number(env.NCBI_GAP_MS) || 0);
  return Math.ceil(1000 / (env.NCBI_API_KEY ? NCBI_LIMITS.withKey : NCBI_LIMITS.withoutKey)) + 25;
}

// Full jitter exponential back-off: a random wait between base and base * 2^attempt, never below what the server asked for.
export function backoffMs(attempt, { base = 700, cap = 60000, retryAfterMs = 0, random = Math.random } = {}) {
  const ceiling = Math.min(cap, base * 2 ** Math.max(0, attempt));
  return Math.max(retryAfterMs, Math.round(base + random() * Math.max(0, ceiling - base)));
}

export function createController({ now = () => Date.now(), sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  const blank = () => ({ next:0, failures:0, openUntil:0, opened:0, sent:0, throttled:0, throttledAt:0, lastStatus:0, lastError:"", lastAt:0, waitMs:0, pauseUntil:0 });
  const st = blank(), queue = [], times = []; let pumping = false, turn = 0;
  const threshold = env => Math.max(2, Number(env.NCBI_CIRCUIT_FAILURES || 6)), coolMs = env => Math.max(1000, Number(env.NCBI_CIRCUIT_MS || 60000));
  const circuit = env => { if (env.NCBI_CIRCUIT !== "off" && st.openUntil > now()) return new NcbiError("NCBI circuit open after repeated failures; retrying after " + Math.ceil((st.openUntil - now()) / 1000) + " s", { retryable:true, circuit:true, retryAfterMs:st.openUntil - now() }); return null; };
  // One request leaves at a time. Someone waiting at the screen goes before background work, but every fourth turn goes to whoever has waited longest,
  // so background surveillance is slowed by people and never stopped by them.
  const pump = async () => {
    if (pumping) return; pumping = true;
    while (queue.length) {
      const due = Math.max(st.next, st.pauseUntil), wait = due - now();
      if (wait > 0) { st.waitMs += wait; await sleep(wait); if (st.pauseUntil > due) continue; }
      const front = ++turn % 4 ? queue.findIndex(x => !x.background) : 0, x = queue.splice(Math.max(0, front), 1)[0], broken = circuit(x.env);
      if (broken) { x.fail(broken); continue; }
      st.next = Math.max(now(), st.next) + minGapMs(x.env); st.sent++; x.go();
    }
    pumping = false;
  };
  return {
    stats:() => ({ ...st, open:st.openUntil > now(), waiting:queue.length, times:times.slice() }),
    reset() { Object.assign(st, blank()); times.length = 0; },
    // Waits for this caller's turn. A server-requested pause (Retry-After) holds every caller, not only the one that was told, including those already waiting.
    async gate(env = {}) {
      const broken = circuit(env); if (broken) throw broken;
      await new Promise((go, fail) => { queue.push({ env, go, fail, background:env.NCBI_BACKGROUND === true }); pump(); });
    },
    // How many requests may be under way together: the full number normally, one while PubMed has lately asked for less, half after a failure.
    lanes(max) { return now() - st.throttledAt < 60000 && st.throttledAt ? 1 : st.failures ? Math.max(1, Math.floor(max / 2)) : max; },
    // Records the outcome of one call. Server trouble (429, 5xx, cut-off answers) counts toward the breaker; any success closes it.
    record(env = {}, { ok, status = 0, retryAfterMs = 0, error = "", ms = 0 } = {}) {
      st.lastAt = now(); st.lastStatus = status;
      if (ms > 0) { times.push(ms); if (times.length > 300) times.shift(); }
      if (ok) { st.failures = 0; return; }
      st.lastError = String(error || "HTTP " + status).slice(0, 200);
      if (status === 429) { st.throttled++; st.throttledAt = now(); }
      if (retryAfterMs > 0) st.pauseUntil = Math.max(st.pauseUntil, now() + retryAfterMs);
      if (status === 429 || status >= 500 || /incomplete|timed? ?out|aborted|fetch failed|network/i.test(st.lastError)) {
        st.failures++;
        if (env.NCBI_CIRCUIT !== "off" && st.failures >= threshold(env)) { st.openUntil = now() + coolMs(env); st.opened++; st.failures = 0; }
      }
    },
  };
}

// The request a call becomes: GET with the parameters in the URL, or POST with them as a form body when the term or id list is long.
export function buildRequest(operation, query) {
  const url = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/" + operation + ".fcgi", params = new URLSearchParams(query);
  const long = String(query.term || "").length > POST_ABOVE || String(query.id || "").length > POST_ABOVE;
  return long ? { url, init:{ method:"POST", headers:{ "Content-Type":"application/x-www-form-urlencoded" }, body:params.toString() }, post:true }
    : { url:url + "?" + params.toString(), init:{ method:"GET" }, post:false };
}

export const controller = createController();
