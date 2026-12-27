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
  // ---- A client's MAH list by product and strength, on the client's card: choose a file, see what it changes, then save. ----
  const ml = {};   // client id -> { draft, text, name, keep, view, show, busy }
  const of = id => ml[id] || (ml[id] = { keep:true, show:"verify" }), names = (l, n) => esc(l.slice(0, n || 6).join(", ")) + (l.length > (n || 6) ? " and " + (l.length - (n || 6)) + " more" : "");
  window.mahDraft = id => Boolean(ml[id] && ml[id].draft);
  window.mahPick = (c, label) => '<label class="mah-file"><span>' + esc(label) + ' <span class="sub">(.md, .csv or .txt)</span></span><input type="file" accept=".md,.csv,.txt,.tsv,text/plain,text/markdown,text/csv" data-mahfile="' + esc(c.id) + '"></label>';
  const btn = (id, op, label, cls) => '<button type="button" class="btn ' + (cls || "outline") + ' sm" data-mahdo="' + op + '" data-of="' + esc(id) + '">' + label + "</button>";
  function draftHtml(c, m) {
    const p = m.draft, line = (b, t) => "<li><b>" + b + "</b> " + t + "</li>";
    if (p.errors.length) return '<div class="mah-draft"><p class="mah-bad"><b>This file cannot be saved yet.</b> ' + p.errors.map(esc).join(". ") + ".</p><div class=\"mah-acts\">" + btn(c.id, "cancel", "Close") + "</div>" + window.mahPick(c, "Choose another file") + "</div>";
    return '<div class="mah-draft"><p><b>' + esc(m.name) + "</b><br>" + p.products + " products, " + p.strengths + " strengths, " + p.records + " records. Nothing is saved yet.</p><ul>" +
      (p.added.length ? line("New countries:", names(p.added, 20)) : "") + (p.gone.length ? line("No longer listed:", names(p.gone, 20)) : "") + (p.carib.length ? line("Region, not a country:", esc(p.carib.join(", ")) + ". Its members count, each marked to check.") : "") +
      (p.notListed.length ? line("Watched but not in the file:", names(p.notListed, 10) + ". Their articles show as Check MAH.") : "") + (p.onlyWider.length ? line("Only in a combination:", names(p.onlyWider, 10)) : "") + (p.notWatched.length ? line("In the file but not watched:", names(p.notWatched, 10)) : "") +
      (p.verify ? line("To verify:", p.verify + " of " + p.records + " records have a passed, missing or unclear date.") : "") + p.notes.map(n => line("Check the file:", esc(n))).join("") + "</ul>" +
      (p.gone.length ? '<label class="check"><input type="checkbox" data-mahkeep="' + esc(c.id) + '"' + (m.keep ? " checked" : "") + ">&nbsp;Show articles from " + names(p.gone, 4) + " as Check MAH, not as outside</label>" : "") +
      '<div class="mah-acts">' + btn(c.id, "save", "Save this list", " ") + btn(c.id, "cancel", "Cancel") + "</div></div>";
  }
  function viewHtml(c, m) {
    const v = m.view, open = v.rows.filter(r => r.verify.length && !r.checked), done = v.rows.filter(r => r.checked), has = k => open.filter(r => r.verify.some(x => x.kind === k)), OPT = [["verify", "All to verify", open], ["dates", "Approval date missing or different", has("dates")], ["passed", "Stated validity has ended", has("passed")], ["unclear", "Validity not clear", has("unclear")], ["none", "No validity stated", has("none")], ["done", "Checked", done], ["all", "Every record", v.rows]], cur = OPT.find(o => o[0] === m.show) || OPT[0], shown = cur[2].slice(0, 300);
    return '<div class="mah-view"><label>Show <select data-mahshow="' + esc(c.id) + '">' + OPT.map(o => '<option value="' + o[0] + '"' + (o === cur ? " selected" : "") + ">" + o[1] + " (" + o[2].length + ")</option>").join("") + '</select></label><div class="mah-t"><table><thead><tr><th scope="col">Product</th><th scope="col">Country</th><th scope="col">Approved, as listed</th><th scope="col">Validity, as listed</th><th scope="col">To check</th></tr></thead><tbody>' +
      shown.map(r => '<tr><td><b>' + esc(r.product) + '</b><span class="sub">' + esc(r.strength) + "</span></td><td>" + esc(r.place) + "</td><td>" + esc(r.approved || "Not stated") + "</td><td>" + esc(r.validity || "Not stated") + "</td><td>" + (r.checked ? "Checked " + esc(istD(r.checked.at)) + ": " + esc(r.checked.note) + ' <button type="button" class="linkbtn" data-mahdo="undo" data-of="' + esc(c.id) + '" data-key="' + esc(r.key) + '">Undo</button>' : r.verify.length ? esc(r.verify.map(x => x.text).join(". ")) + ' <button type="button" class="linkbtn" data-mahdo="check" data-of="' + esc(c.id) + '" data-key="' + esc(r.key) + '" aria-label="Mark as checked: ' + esc(r.product + ", " + r.place) + '">Mark as checked</button>' : "Nothing") + "</td></tr>").join("") + "</tbody></table></div>" +
      (cur[2].length > shown.length ? '<p class="sub">Showing 300. Download the list for the rest.</p>' : "") + (shown.length ? "" : '<p class="sub">Nothing here.</p>') + "</div>";
  }
  const inner = c => { const m = of(c.id), l = c.mahList; if (m.draft) return draftHtml(c, m);
    return "<p>" + l.products + " products, " + l.records + " records, version " + l.version + ", saved " + esc(istD(l.at)) + (l.source ? " from " + esc(l.source) : "") + '. Each article is checked against its own molecule. It records what the source listed, not that an approval is still in force.</p><div class="mah-acts">' + btn(c.id, "view", m.view ? "Hide the records" : "Show the records") + btn(c.id, "csv", "Download") + btn(c.id, "remove", "Go back to the country list") + "</div>" + (m.view ? viewHtml(c, m) : "") + window.mahPick(c, "Replace with a newer file"); };
  window.mahCardHtml = c => '<details class="cc-mah" open><summary>MAH list by product <span class="sub">' + (c.mahList ? (c.mahCountries || []).length + " countries" : "not saved yet") + '</span></summary><div class="cc-mah" data-mahbox="' + esc(c.id) + '">' + inner(c) + "</div></details>";
  const paintMah = id => { const c = (data.clients || []).find(x => x.id === id), b = document.querySelector('[data-mahbox="' + CSS.escape(id) + '"]'); if (c && b) b.innerHTML = inner(c); else render(); };
  async function pickMah(id, file) {
    if (file.size > 600000) return message("That file is too large for a list of products.", true); const m = of(id);
    try { m.text = await file.text(); m.name = file.name; m.keep = true; m.draft = await api("mah-list", { op:"preview", client:id, text:m.text }); m.view = null; paintMah(id); } catch (x) { message(x.message, true); }
  }
  async function doMah(t) {
    const id = t.dataset.of, op = t.dataset.mahdo, m = of(id); t.disabled = true;
    try {
      if (op === "cancel") { m.draft = null; m.text = ""; const c = data.clients.find(x => x.id === id); return c.mahList ? paintMah(id) : render(); }
      if (op === "save") { const r = await api("mah-list", { op:"save", client:id, text:m.text, name:m.name, keepEarlier:m.keep, version:m.draft.version }); m.draft = null; m.text = ""; m.view = null; await refresh(); return message("MAH list saved, version " + r.version + "."); }
      if (op === "remove") { if (!confirm("Go back to the plain list of countries? The product list stays on file as a version.")) return; await api("mah-list", { op:"remove", client:id }); m.view = null; await refresh(); return message("The plain country list is used again."); }
      if (op === "csv") return await downloadPost("/api/mah-list", { op:"csv", client:id }, "mah-list.csv");
      if (op === "view" && m.view) { m.view = null; return paintMah(id); }
      if (op === "check") { const note = prompt("What did you check it against? For example: regulator website, 27 Dec 2026"); if (!note) return; await api("mah-list", { op:"check", client:id, key:t.dataset.key, note }); }
      if (op === "undo") await api("mah-list", { op:"check", client:id, key:t.dataset.key, undo:true });
      const box = document.querySelector('[data-mahbox="' + CSS.escape(id) + '"] .mah-t'), y = box ? box.scrollTop : 0; m.view = await api("mah-list", { op:"view", client:id }); paintMah(id); const b2 = document.querySelector('[data-mahbox="' + CSS.escape(id) + '"] .mah-t'); if (b2) b2.scrollTop = y;
    } catch (x) { message(x.message, true); } finally { if (t.isConnected) t.disabled = false; }
  }
  document.addEventListener("change", e => {
    const t = e.target, d = t.dataset || {}, a = fcState.list[fcState.i];
    if (d.stog && a) { const p = (data.assignments || []).find(x => x.id === d.stog); if (p) { pickOf(a, p).v = t.value; fcRedraw('[data-stog="' + CSS.escape(p.id) + '"]'); } return; }
    if (d.stogwhy && a) { const p = (data.assignments || []).find(x => x.id === d.stogwhy); if (p) pickOf(a, p).reason = t.value; return; }
    if (d.sctogether) { t.disabled = true; api("client-auto", { client:d.sctogether, screenTogether:t.checked }).then(() => refresh()).then(() => message("Saved.")).catch(x => { t.disabled = false; t.checked = !t.checked; message(x.message, true); }); return; }
    if (d.ccfour) { t.disabled = true; api("client-auto", { client:d.ccfour, fourDates:t.checked }).then(() => refresh()).then(() => message(t.checked ? "Four-date look-back is on for this client. It runs with the next scheduled pass." : "Back to one date.")).catch(x => { t.disabled = false; t.checked = !t.checked; message(x.message, true); }); return; }
    if (d.mahfile) { const file = t.files && t.files[0]; if (file) pickMah(d.mahfile, file); return; }
    if (d.mahkeep) { ml[d.mahkeep].keep = t.checked; return; }
    if (d.mahshow) { ml[d.mahshow].show = t.value; paintMah(d.mahshow); return; }
    if (d.mahtick !== undefined) { filt.mah = t.checked ? "1" : ""; filt.mahU = ""; again(); }
  });
  document.addEventListener("click", e => {
    const t = e.target.closest && e.target.closest("[data-mahu],[data-mahsave],[data-fcat],[data-mahdo]"); if (!t) return;
    if (t.dataset.fcat) { fcOpen(t.dataset.fcat); return; }
    if (t.dataset.mahdo) { doMah(t); return; }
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
  ".cc-mah,.mah-draft,.mah-view{grid-template-columns:minmax(0,1fr)}details.cc-mah,.cc-mah>*{min-width:0;max-width:100%}.mah-file input{width:100%;min-width:0}.cc-mah p{margin:0;overflow-wrap:anywhere;font-size:13px;max-width:75ch}.mah-file{display:grid;gap:4px;margin:4px 0 0;font-size:13px;font-weight:600}.mah-acts{display:flex;flex-wrap:wrap;gap:8px}.mah-draft,.mah-view{display:grid;gap:10px;padding:12px;border:1px solid var(--border);border-radius:10px;background:var(--card);min-width:0}.mah-draft ul{margin:0;padding-left:18px;display:grid;gap:4px;font-size:13px}.mah-bad{color:var(--red)}",
  ".mah-t{overflow:auto;max-height:420px}.mah-t table{width:100%;min-width:640px;font-size:13px}.mah-t td .sub{display:block}.mah-t td,.mah-t th{vertical-align:top}.mah-view label{display:flex;flex-flow:row wrap;justify-content:flex-start;gap:8px;align-items:center;margin:0;font-size:13px}.mah-view select{width:auto;max-width:100%}",
  ".stog{display:grid;gap:8px;padding:10px 12px;margin:0 0 12px;border:1px solid var(--border);border-radius:10px}.stog-r{display:grid;gap:6px}.stog-r label{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.2fr);gap:8px;align-items:center;margin:0;font-weight:600}.stog-r select{width:100%;margin:0}.stog-r .sub{display:block;font-weight:400}.stog-now{display:grid;gap:2px}",
  ".pace{margin:16px 0 0;padding:10px 14px;border:1px solid var(--border);border-radius:10px;background:var(--card)}.pace summary{cursor:pointer;padding:4px 0}#pacebox .pool-t{margin-top:8px}",
  "html[data-mw] .mahbar label{min-height:44px}html[data-mw] .mahbar .linkbtn{min-height:44px}html[data-mw] .pace summary{min-height:44px}html[data-mw] .stog select{min-height:44px}html[data-mw] .cc-mah .btn{min-height:44px;width:100%}",
].join("");
