// Faster screening (pilot, flag faster_screening) and the "Only MAH countries" tick (flag mah_filter).
//
// Runs inside the full app after the other scripts. Sent to the browser as source text: it must not use anything from this module's scope.
export function screeningClient() {
  "use strict";
  const byId = id => document.getElementById(id), plural = (n, one, many) => n + " " + (n === 1 ? one : many || one + "s");
  const fast = () => Boolean(data) && flagOnC("faster_screening"), LATER = "later", SAME = "same";
  const clientOf = a => (data.clients || []).find(c => c.id === a.client) || null, nameOf = a => (clientOf(a) || {}).name || a.portfolio;
  const NAMES = { potential_icsr:"Potential ICSR", aggregate_safety:"Safety (aggregate)", excluded:"Reject", full_text_needed:"Full text needed" };

  // ---- One screening for several clients: the same article, still undecided, for another client that allows it, held by the same person.
  const picks = {}, drugs = a => (a.molecules || []).map(m => String(m).toLowerCase()).sort().join("|");
  const peersOf = a => { const c = clientOf(a), me = data.viewer.email, mgr = data.viewer.role === "manager"; if (!fast() || !c || !c.screenTogether || a.disposition) return [];
    return (data.assignments || []).filter(x => x.pmid === a.pmid && x.id !== a.id && x.client !== a.client && undecided(x) && (x.reviewer === me || (mgr && !x.reviewer)) && (clientOf(x) || {}).screenTogether); };
  const pickOf = (a, p) => picks[a.id + "|" + p.id] || (picks[a.id + "|" + p.id] = { v:drugs(a) === drugs(p) ? SAME : LATER, reason:"" });
  function peersHtml(a) {
    const list = peersOf(a); if (!list.length) return "";
    return '<div class="stog" role="group" aria-label="Other clients"><b>Also decide for</b>' + list.map(p => { const k = pickOf(a, p), other = drugs(a) !== drugs(p);
      return '<div class="stog-r"><label><span>' + esc(nameOf(p)) + (other ? '<span class="sub">Other molecule: ' + esc((p.molecules || []).join(", ")) + "</span>" : "") + '</span><select data-stog="' + esc(p.id) + '"><option value="same"' + (k.v === SAME ? " selected" : "") + ">Same decision</option>" +
        Object.keys(NAMES).map(v => '<option value="' + v + '"' + (k.v === v ? " selected" : "") + ">" + NAMES[v] + "</option>").join("") + '<option value="later"' + (k.v === LATER ? " selected" : "") + ">Leave in my queue</option></select></label>" +
        (k.v === "excluded" ? '<label class="sub">Reason<select data-stogwhy="' + esc(p.id) + '"><option value="">Choose…</option>' + reasonsFor(p.client).map(r => '<option value="' + esc(r) + '"' + (r === k.reason ? " selected" : "") + ">" + esc(reasonLabel(p.client, r)) + "</option>").join("") + "</select></label>" : "") + "</div>"; }).join("") +
      '<span class="sub">Each client gets its own record and its own QC check.</span></div>';
  }
  // Called by the panel before a decision is saved: null stops it, otherwise what to send along and which other clients to decide.
  window.fcBefore = (a, value, reason) => {
    if (!fast()) return {};
    const peers = [];
    for (const p of peersOf(a)) { const k = pickOf(a, p); if (k.v === LATER) continue; const v = k.v === SAME ? value : k.v, why = v !== "excluded" ? "" : k.v === SAME ? reason : k.reason;
      if (v === "excluded" && !reasonsFor(p.client).includes(why)) { message("Choose the rejection reason for " + nameOf(p) + ".", true); if (k.v === SAME) { k.v = "excluded"; fcRedraw("[data-stogwhy]"); } return null; }
      peers.push({ p, v, why }); }
    return { body:{ seconds:clock.stop(a.id) }, peers };
  };
  window.fcAfter = async (a, note, pre) => {
    const done = [], failed = [];
    for (const x of pre.peers || []) { try { await api("disposition", { id:x.p.id, value:x.v, reason:x.why, note, baseAt:"", togetherWith:a.id }); done.push(x.p); } catch (e) { failed.push(nameOf(x.p) + ": " + e.message); } }
    for (const p of done) { const i = fcState.list.findIndex(y => y.id === p.id); if (i < 0) continue; fcState.list.splice(i, 1); if (i < fcState.i) fcState.i--; }
    fcState.i = Math.max(0, Math.min(fcState.i, fcState.list.length - 1));
    return { text:done.length ? " Also recorded for " + done.map(nameOf).join(", ") + "." : "", error:failed.length ? "Not recorded for " + failed.join("; ") + ". It stays in your queue." : "" };
  };

  // ---- Time per decision: only time with the article open and someone working; a pause counts for a minute at most.
  const clock = { id:"", ms:0, last:0,
    beat() { if (!this.last) { this.last = Date.now(); return; } const now = Date.now(); this.ms += Math.min(now - this.last, 60000); this.last = now; },
    start(id) { if (this.id === id) return; this.id = id; this.ms = 0; this.last = Date.now(); },
    stop(id) { if (this.id !== id) return undefined; this.beat(); const s = Math.max(1, Math.round(this.ms / 1000)); return s <= 3600 ? s : undefined; } };
  for (const ev of ["pointermove", "pointerdown", "keydown", "wheel", "touchmove"]) document.addEventListener(ev, () => { if (fcState.open && !document.hidden && Date.now() - clock.last > 1000) clock.beat(); }, { passive:true, capture:true });
  document.addEventListener("visibilitychange", () => { if (!fcState.open) return; if (document.hidden) { clock.beat(); clock.last = 0; } else clock.last = Date.now(); });

  const baseDraw = window.fcDraw;
  window.fcDraw = function () {
    const out = baseDraw.apply(this, arguments), a = fcState.list[fcState.i]; if (!a || !fast()) return out;
    clock.start(a.id);
    const side = document.querySelector("#fcdlg .fcside"), dec = side && side.querySelector(".sdec"); if (!dec) return out;
    const now = a.disposition ? '<div class="fcsg stog-now"><b>Decided now: ' + esc(NAMES[a.disposition.value] || a.disposition.value) + "</b>" + (a.disposition.reason ? '<span class="sub">' + esc(a.disposition.reason) + "</span>" : "") + (a.qc && a.qc.status === "returned" && a.qc.note ? '<span class="sub">QC: ' + esc(a.qc.note) + "</span>" : "") + "</div>" : "";
    if (now) dec.insertAdjacentHTML("beforebegin", now);
    const html = peersHtml(a); if (html) dec.insertAdjacentHTML("beforebegin", html);
    return out;
  };
  document.addEventListener("change", e => {
    const t = e.target, d = t.dataset || {}, a = fcState.list[fcState.i];
    if (d.stog && a) { const p = (data.assignments || []).find(x => x.id === d.stog); if (p) { pickOf(a, p).v = t.value; fcRedraw('[data-stog="' + CSS.escape(p.id) + '"]'); } return; }
    if (d.stogwhy && a) { const p = (data.assignments || []).find(x => x.id === d.stogwhy); if (p) pickOf(a, p).reason = t.value; return; }
    if (d.sctogether) { t.disabled = true; api("client-auto", { client:d.sctogether, screenTogether:t.checked }).then(() => refresh()).then(() => message("Saved.")).catch(x => { t.disabled = false; t.checked = !t.checked; message(x.message, true); }); return; }
    if (d.mahtick !== undefined) { filt.mah = t.checked ? "1" : ""; filt.mahU = ""; again(); }
  });
  document.addEventListener("click", e => {
    const t = e.target.closest && e.target.closest("[data-mahu],[data-mahsave],[data-fcat]"); if (!t) return;
    if (t.dataset.fcat) { fcOpen(t.dataset.fcat); return; }
    if (t.dataset.mahu !== undefined) { filt.mahU = filt.mahU ? "" : "1"; again(); return; }
    const box = document.querySelector('[data-mahlist="' + CSS.escape(t.dataset.mahsave) + '"]'); t.disabled = true;
    api("client-auto", { client:t.dataset.mahsave, mahCountries:box.value }).then(() => refresh()).then(() => message("MAH countries saved.")).catch(x => { t.disabled = false; message(x.message, true); });
  });
  const again = () => { if (tab === "My Queue" && byId("mqbox")) { const b = byId("mwstart"); if (b) b.textContent = "Start screening · " + fcItems().length; loadMyQueue(); } else render(); };

  // ---- The pace, under My Queue.
  const pace = { r:null, err:"" }, secs = s => s == null ? "–" : s < 90 ? s + " s" : (s / 60).toFixed(1) + " min";
  function drawPace() {
    const box = byId("pacebox"), r = pace.r; if (!box) return;
    if (!r || !r.people.length) { box.innerHTML = pace.err ? '<p class="sub">' + esc(pace.err) + "</p>" : ""; return; }
    const open = box.querySelector("details"), was = open && open.open, me = r.people.find(p => p.email === data.viewer.email);
    const head = me ? "You: " + plural(me.decisions, "decision") + (me.median == null ? "" : ", usually " + secs(me.median) + " each") : plural(r.people.length, "person", "people") + " screened";
    box.innerHTML = '<details class="pace"' + (was ? " open" : "") + "><summary><b>Screening pace, last " + r.days + ' days</b> <span class="sub">' + esc(head) + '</span></summary><div class="pool-t"><table><thead><tr><th scope="col">Person</th><th scope="col" class="n">Decided</th><th scope="col" class="n">Usual time</th><th scope="col" class="n">Per hour</th></tr></thead><tbody>' +
      r.people.map(p => '<tr><th scope="row">' + esc(p.name) + '</th><td class="n">' + p.decisions + '</td><td class="n">' + secs(p.median) + '</td><td class="n">' + (p.perHour == null ? "–" : p.perHour) + "</td></tr>").join("") +
      '</tbody></table></div><p class="sub">A measure, not a target. Time is counted only in the one-by-one panel, while someone is working on the article.' + (data.viewer.role === "manager" ? "" : " Only you and managers see your numbers.") + "</p></details>";
  }
  const base = window.render;
  window.render = function () {
    const out = base.apply(this, arguments), q = byId("mqbox");
    if (tab === "My Queue" && q && fast()) { if (!byId("pacebox")) { const el = document.createElement("div"); el.id = "pacebox"; q.after(el); } drawPace(); api("screening-pace", {}).then(r => { pace.r = r; pace.err = ""; drawPace(); }).catch(x => { pace.err = x.message; drawPace(); }); }
    return out;
  };
}
export const SCREENING_SCRIPT = "(" + screeningClient.toString() + ")();";
export const SCREENING_CSS = [
  ".mahbar{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:center;margin:0 0 12px;font-size:13px}.mahbar label{display:inline-flex;flex-direction:row;gap:8px;align-items:center;margin:0;font-weight:600;cursor:pointer}.mahbar input{width:18px;height:18px;margin:0}",
  ".cc-mah{display:grid;gap:6px;width:100%}.cc-mah textarea{width:100%;min-height:64px}.cc-mah .btn{justify-self:start}",
  ".stog{display:grid;gap:8px;padding:10px 12px;margin:0 0 12px;border:1px solid var(--border);border-radius:10px}.stog-r{display:grid;gap:6px}.stog-r label{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.2fr);gap:8px;align-items:center;margin:0;font-weight:600}.stog-r select{width:100%;margin:0}.stog-r .sub{display:block;font-weight:400}.stog-now{display:grid;gap:2px}",
  ".pace{margin:16px 0 0;padding:10px 14px;border:1px solid var(--border);border-radius:10px;background:var(--card)}.pace summary{cursor:pointer;padding:4px 0}#pacebox .pool-t{margin-top:8px}",
  "html[data-mw] .mahbar label{min-height:44px}html[data-mw] .mahbar .linkbtn{min-height:44px}html[data-mw] .pace summary{min-height:44px}html[data-mw] .stog select{min-height:44px}html[data-mw] .cc-mah .btn{min-height:44px;width:100%}",
].join("");
