// LiteraSift 3.0 Beta: the review workspace additions, run in the browser after the main page script.
//
// The main page is one classic script; its top-level functions (openReview, api, cmdBuild, refresh) and variables (data, active, rvIds)
// are globals, so this second script extends them in place instead of copying them. Everything here checks the workspace_v3 flag at the
// moment of use, so switching the flag off in Settings returns the screens to 2.x without a reload of this code.
//
// What it adds:
// - Review window: article tabs, focus mode (F), an adjustable split between the article and the decision, the stored PDF shown beside
//   the decision, and unsaved-draft recovery. Drafts are kept on this device (localStorage) until the decision is saved; a save sends the
//   article's revision, so a change by someone else in the meantime is refused and the draft is offered back instead of being lost.
// - Repository: every article the viewer may see, from /api/v3/reviews, in a virtualized table (only the visible rows are drawn) with
//   chosen columns, saved views, and a lifecycle board (Kanban by workflow state). Managers also get the workflow consistency check.
// - Allocation preview: before an allocation is saved, what it would move and each person's work before and after, to confirm or cancel.
// - Command palette actions for all of the above.
//
// The function below is sent to the browser as source text (see WORKBENCH_SCRIPT), so it must not use anything from this module's scope.
export function workbenchClient() {
  "use strict";
  // data, active and rvIds are let bindings of the main script: shared by name across scripts, but not properties of window.
  const D = () => (typeof data !== "undefined" && data) || null;
  const on = () => typeof flagOnC === "function" && flagOnC("workspace_v3");
  const allocOn = () => typeof flagOnC === "function" && flagOnC("allocation_preview");
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* storage full or blocked: drafts are best effort */ } },
    del(k) { try { localStorage.removeItem(k); } catch (_) { /* ignore */ } },
    sget(k, d) { try { const v = sessionStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (_) { return d; } },
    sset(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* ignore */ } },
  };
  const E = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
  const byId = id => document.getElementById(id);
  const STATES = [["unallocated", "Not allocated"], ["screening", "Screening"], ["full_text_needed", "Full text needed"], ["qc_pending", "Awaiting QC"],
    ["qc_returned", "Returned by QC"], ["medical_review", "Medical review"], ["closed", "Closed"]];
  const stateLabel = s => (STATES.find(x => x[0] === s) || [s, s])[1];
  const DECISIONS = { excluded:"Rejected", aggregate_safety:"Safety present (aggregate)", potential_icsr:"Potential ICSR", full_text_needed:"Full text needed" };
  const who = e => { if (!e) return ""; const p = ((D() && D().profiles) || []).find(x => x.email === e); return (p && p.name) || String(e).split("@")[0]; };
  const time = iso => { try { return new Date(iso).toLocaleString([], { day:"numeric", month:"short", hour:"2-digit", minute:"2-digit" }); } catch (_) { return iso; } };
  const isManager = () => Boolean(D() && D().viewer && D().viewer.role === "manager");
  const getJson = async path => { const r = await fetch(path, { headers:{ Accept:"application/json" } }); const j = await r.json().catch(() => null); if (!r.ok || !j) throw new Error((j && j.error) || "The server answered with an error (HTTP " + r.status + ")."); return j; };

  // ---------------------------------------------------------------- review window
  const ws = { id:"", rev:"", saved:null, timer:0 };
  const draftKey = id => "ls3.draft." + id;
  const tabsGet = () => store.sget("ls3.tabs", []);
  const tabsSet = t => store.sset("ls3.tabs", t);
  function formValues() { const f = byId("review"); return f ? { status:f.elements.status.value, note:f.elements.note.value } : null; }

  function ensureChrome() {
    const nav = byId("rvnav"), dlg = byId("dialog"); if (!nav || !dlg) return;
    if (!byId("ls3tools")) {
      const tools = document.createElement("span"); tools.id = "ls3tools"; tools.className = "ls3-tools";
      tools.innerHTML = '<span id="ls3draftst" class="sub" aria-live="polite"></span><button type="button" class="btn outline sm" id="ls3pdfbtn" hidden title="Show the stored PDF beside the decision">Show PDF</button><button type="button" class="btn outline sm" id="ls3focus" title="Focus mode: use the whole screen (F)" aria-pressed="false">Focus</button>';
      nav.insertBefore(tools, nav.querySelector(".rvpos"));
      byId("ls3focus").addEventListener("click", toggleFocus);
      byId("ls3pdfbtn").addEventListener("click", () => { store.sset("ls3.pdf", !store.sget("ls3.pdf", false)); applyPdf(); });
    }
    if (!byId("ls3tabs")) { const t = document.createElement("div"); t.id = "ls3tabs"; t.className = "ls3-tabs"; t.setAttribute("role", "tablist"); t.setAttribute("aria-label", "Open articles"); nav.insertAdjacentElement("afterend", t);
      t.addEventListener("click", e => { const x = e.target.closest("[data-ls3close]"); if (x) { e.stopPropagation(); closeTab(x.dataset.ls3close); return; } const b = e.target.closest("[data-ls3tab]"); if (b && b.dataset.ls3tab !== ws.id) openReview(b.dataset.ls3tab); }); }
    const f = byId("review");
    if (f && !f.elements.rev) { const h = document.createElement("input"); h.type = "hidden"; h.name = "rev"; f.appendChild(h); }
    if (f && !byId("ls3draft")) { const bar = document.createElement("div"); bar.id = "ls3draft"; bar.className = "ls3-draft"; bar.hidden = true; f.insertAdjacentElement("beforebegin", bar);
      bar.addEventListener("click", e => { if (e.target.closest("[data-ls3restore]")) restoreDraft(); else if (e.target.closest("[data-ls3discard]")) { store.del(draftKey(ws.id)); bar.hidden = true; drawTabs(); draftStatus(""); } }); }
    if (f && !f.dataset.ls3) { f.dataset.ls3 = "1"; f.addEventListener("input", keepDraft); f.addEventListener("change", keepDraft); }
    const grid = byId("detail") && byId("detail").parentElement && byId("detail").parentElement.parentElement;
    if (grid && !byId("ls3split")) {
      grid.id = grid.id || "rvgrid"; const d = document.createElement("div"); d.id = "ls3split"; d.className = "ls3-split"; d.setAttribute("role", "separator"); d.setAttribute("aria-orientation", "vertical");
      d.setAttribute("aria-label", "Drag to resize the article and decision panes"); d.tabIndex = 0; grid.insertBefore(d, grid.children[1]); wireSplit(grid, d);
    }
    if (!dlg.dataset.ls3) { dlg.dataset.ls3 = "1"; dlg.addEventListener("close", () => { dlg.classList.remove("ls3-focus"); if (repo.open) repo.reload(); }); }
  }

  // Article tabs: up to eight articles opened in this browser tab; a dot marks one with an unsaved draft.
  function addTab(id) { let t = tabsGet().filter(x => x !== id); t.push(id); while (t.length > 8) t.shift(); tabsSet(t); }
  function closeTab(id) { const t = tabsGet().filter(x => x !== id); tabsSet(t); if (id === ws.id) { if (t.length) openReview(t[t.length - 1]); else byId("dialog").close(); } else drawTabs(); }
  function drawTabs() {
    const box = byId("ls3tabs"); if (!box) return; const t = tabsGet(); box.hidden = !on() || t.length < 2;
    const arts = (D() && D().articles) || {}, items = (D() && D().assignments) || [];
    box.innerHTML = t.map(id => { const a = items.find(x => x.id === id); if (!a) return ""; const title = ((arts[a.pmid] || {}).title || "PMID " + a.pmid), dirty = Boolean(store.get(draftKey(id), null));
      return '<span class="ls3-tab' + (id === ws.id ? " on" : "") + '"><button type="button" role="tab" aria-selected="' + (id === ws.id) + '" data-ls3tab="' + E(id) + '" title="' + E(title) + '">' + (dirty ? '<i class="ls3-dot" aria-label="Unsaved draft"></i>' : "") + E(a.pmid) + " · " + E(title.slice(0, 34)) + (title.length > 34 ? "…" : "") + '</button><button type="button" class="ls3-x" data-ls3close="' + E(id) + '" aria-label="Close tab">×</button></span>';
    }).join("");
  }

  // Focus mode: the review window takes the whole screen.
  function toggleFocus() { const d = byId("dialog"); if (!d || !d.open) return; const onNow = d.classList.toggle("ls3-focus"); store.set("ls3.focus", onNow); const b = byId("ls3focus"); if (b) { b.setAttribute("aria-pressed", String(onNow)); b.textContent = onNow ? "Exit focus" : "Focus"; } }

  // Adjustable split: drag the bar or use the arrow keys; the share is kept on this device. Narrow screens keep the stacked layout.
  function applySplit(grid) {
    const wide = window.matchMedia("(min-width: 1000px)").matches && on(), bar = byId("ls3split");
    if (bar) bar.hidden = !wide;
    if (!wide) { grid.style.gridTemplateColumns = ""; return; }
    const r = Math.max(.25, Math.min(.75, Number(store.get("ls3.split", .5)) || .5)); grid.style.gridTemplateColumns = r + "fr 10px " + (1 - r) + "fr"; if (bar) bar.setAttribute("aria-valuenow", String(Math.round(r * 100)));
  }
  function wireSplit(grid, bar) {
    let drag = false;
    bar.addEventListener("pointerdown", e => { drag = true; bar.setPointerCapture(e.pointerId); e.preventDefault(); });
    bar.addEventListener("pointermove", e => { if (!drag) return; const b = grid.getBoundingClientRect(); store.set("ls3.split", Math.max(.25, Math.min(.75, (e.clientX - b.left) / b.width))); applySplit(grid); });
    bar.addEventListener("pointerup", () => { drag = false; });
    bar.addEventListener("keydown", e => { if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return; e.preventDefault(); e.stopPropagation(); store.set("ls3.split", Math.max(.25, Math.min(.75, (Number(store.get("ls3.split", .5)) || .5) + (e.key === "ArrowLeft" ? -.05 : .05)))); applySplit(grid); });
    window.addEventListener("resize", () => applySplit(grid));
  }

  // The stored PDF beside the decision, in the browser's own PDF viewer. Only stored PDFs are shown inline (the server enforces it too).
  function pdfOf(id) { const a = ((D() && D().assignments) || []).find(x => x.id === id), art = a && ((D().articles || {})[a.pmid] || {}); return a && art && art.fullTextKey && /\.pdf$/i.test(art.fullTextKey) ? a.pmid : ""; }
  function applyPdf() {
    const btn = byId("ls3pdfbtn"), detail = byId("detail"); if (!btn || !detail) return; const pmid = on() ? pdfOf(ws.id) : "", show = Boolean(pmid) && store.sget("ls3.pdf", false);
    btn.hidden = !pmid; btn.textContent = show ? "Show text" : "Show PDF"; btn.setAttribute("aria-pressed", String(show));
    let box = byId("ls3pdf");
    if (show) {
      const src = "/api/full-text/" + encodeURIComponent(pmid) + "?inline=1";
      if (!box) { box = document.createElement("div"); box.id = "ls3pdf"; box.className = "ls3-pdf"; detail.insertAdjacentElement("beforebegin", box); }
      if (box.dataset.src !== src) { box.dataset.src = src; box.innerHTML = '<iframe title="Full text PDF" src="' + E(src) + '"></iframe><div class="sub"><a href="' + E(src) + '" target="_blank" rel="noopener">Open the PDF in a new tab</a> · if the PDF does not show here, your browser may only allow downloading it.</div>'; }
      box.hidden = false; detail.hidden = true;
    } else { if (box) box.hidden = true; detail.hidden = false; }
  }

  // Drafts: every change in the decision form is kept on this device; the bar offers it back when the article is opened again.
  function draftStatus(t) { const s = byId("ls3draftst"); if (s) s.textContent = t; }
  function keepDraft() {
    if (!on() || !ws.id) return; clearTimeout(ws.timer);
    ws.timer = setTimeout(() => { const v = formValues(); if (!v) return;
      if (ws.saved && v.status === ws.saved.status && v.note === ws.saved.note) { store.del(draftKey(ws.id)); draftStatus(""); drawTabs(); return; }
      store.set(draftKey(ws.id), { ...v, at:new Date().toISOString(), rev:ws.rev, base:ws.saved }); draftStatus("Draft kept on this device"); drawTabs(); }, 400);
  }
  function offerDraft(conflict) {
    const bar = byId("ls3draft"), d = store.get(draftKey(ws.id), null); if (!bar) return;
    if (!d || !ws.saved || (d.status === ws.saved.status && d.note === ws.saved.note)) { bar.hidden = true; if (d && !conflict) store.del(draftKey(ws.id)); return; }
    const changed = conflict || (d.base && (d.base.status !== ws.saved.status || d.base.note !== ws.saved.note));
    bar.className = "ls3-draft" + (changed ? " warn" : "");
    bar.innerHTML = '<b>' + (changed ? "Someone else changed this article after you started." : "You have an unsaved draft.") + '</b> <span class="sub">Kept ' + E(time(d.at)) + ": status " + E(d.status) + (d.note ? ", note “" + E(d.note.slice(0, 80)) + (d.note.length > 80 ? "…" : "") + "”" : "") + '.' + (changed ? " The form shows the saved version now; restore yours to compare before saving." : "") + '</span> <button type="button" class="btn sm" data-ls3restore="1">Restore my draft</button> <button type="button" class="btn outline sm" data-ls3discard="1">Discard it</button>';
    bar.hidden = false;
  }
  function restoreDraft() { const d = store.get(draftKey(ws.id), null), f = byId("review"); if (!d || !f) return; f.elements.status.value = d.status; if (!f.elements.status.value && ws.saved) f.elements.status.value = ws.saved.status; f.elements.note.value = d.note; byId("ls3draft").hidden = true; draftStatus("Draft restored, not saved yet"); }

  async function loadRev(id) {
    try { const r = await getJson("/api/v3/reviews/" + encodeURIComponent(id)); if (ws.id !== id) return; ws.rev = r.review.rev; const f = byId("review"); if (f && f.elements.rev) f.elements.rev.value = ws.rev;
      // Other 3.0 additions (the QC rework note and the decision trail) use the same answer instead of asking again.
      try { document.dispatchEvent(new CustomEvent("ls3:review", { detail:{ id, data:r } })); } catch (_) { /* a listener's error must not undo the revision */ } }
    catch (_) { /* without a revision the save works as in 2.x, without the conflict check */ }
  }

  const baseOpen = window.openReview;
  window.openReview = function (id, opts) {
    const r = baseOpen.apply(this, arguments);
    try {
      if (!on() || typeof active === "undefined" || !active || active.id !== id || !byId("dialog").open || !byId("screensign") || byId("screensign").dataset.id !== id) { const f = byId("review"); if (f && f.elements.rev) f.elements.rev.value = ""; return r; }
      ensureChrome(); ws.id = id; ws.rev = ""; ws.saved = formValues(); const f = byId("review"); if (f.elements.rev) f.elements.rev.value = "";
      draftStatus(""); addTab(id); drawTabs(); offerDraft(Boolean(opts && opts.conflict)); applyPdf();
      const grid = byId("rvgrid"); if (grid) applySplit(grid);
      const d = byId("dialog"); if (store.get("ls3.focus", false) && !d.classList.contains("ls3-focus")) toggleFocus();
      loadRev(id);
    } catch (e) { console.warn("LiteraSift 3.0 workspace:", e); }
    return r;
  };
  document.addEventListener("keydown", e => {
    const d = byId("dialog"); if (!on() || !d || !d.open || e.altKey || e.ctrlKey || e.metaKey) return; const t = e.target, tag = t && t.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (t && t.isContentEditable)) return;
    if (e.key === "f" || e.key === "F") { e.preventDefault(); toggleFocus(); }
  });

  // ---------------------------------------------------------------- api wrapper: conflicts, drafts and the allocation preview
  const baseApi = window.api;
  window.api = async function (route, body) {
    if (route === "allocation-apply" && body && !body.dryRun && allocOn() && !body._ls3ok) {
      const preview = await baseApi("allocation-apply", { ...body, dryRun:true });
      if (!preview || preview.dryRun !== true) return preview;   // a server without the preview has applied it already: never send it twice
      const ok = await confirmAllocation(preview);
      if (!ok) throw new Error("Allocation cancelled. Nothing was changed.");
      return baseApi(route, body);
    }
    if (route === "review" && body && body.id && on()) {
      // Keep what is being saved as a draft first, so nothing typed is lost if the save is refused.
      store.set(draftKey(body.id), { status:String(body.status || ""), note:String(body.note || ""), at:new Date().toISOString(), rev:String(body.rev || ""), base:body.id === ws.id ? ws.saved : null });
    }
    try {
      const out = await baseApi.apply(this, arguments);
      if (route === "review" && body && body.id) { store.del(draftKey(body.id)); }
      return out;
    } catch (err) {
      if (route === "review" && body && body.id && /Someone else changed this article/.test(err.message)) {
        // The submit handler closes the window on an error; reopen the article with the saved version and the draft offered back.
        const id = body.id; setTimeout(async () => { try { await refresh(); openReview(id, { conflict:true }); } catch (_) { /* the message already shows */ } }, 60);
      }
      throw err;
    }
  };

  function confirmAllocation(p) {
    return new Promise(resolve => {
      let d = byId("ls3alloc"); if (!d) { d = document.createElement("dialog"); d.id = "ls3alloc"; d.className = "ls3-dlg"; document.body.appendChild(d); }
      const people = p.people || [], over = people.filter(x => x.over), rows = people.map(x => '<tr' + (x.over ? ' class="ls3-over"' : "") + '><td>' + E(x.name) + (x.away ? ' <span class="badge amber">away</span>' : "") + '</td><td class="n">' + x.deBefore + " → <b>" + x.deAfter + '</b></td><td class="n">' + x.qcBefore + " → <b>" + x.qcAfter + '</b></td><td class="n">' + x.capacity + '</td><td>' + (x.over ? '<span class="badge red">Over capacity</span>' : "") + "</td></tr>").join("");
      d.innerHTML = '<h2>Check this allocation before it is saved</h2><p>It gives out <b>' + p.moved + ' article' + (p.moved === 1 ? "" : "s") + '</b>' + ((p.skipped || []).length ? " and skips " + (p.skipped || []).length + " (" + E([...new Set((p.skipped || []).map(s => s.why))].join(", ")) + ")" : "") + '.' + (over.length ? ' <b class="ls3-warn">' + over.length + ' ' + (over.length === 1 ? "person goes" : "people go") + ' over capacity.</b>' : "") + '</p>' +
        (rows ? '<div class="tablewrap"><table class="ls3-alloc"><thead><tr><th>Person</th><th>Screening (DE)</th><th>QC</th><th>Capacity</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div><p class="sub">Open work before and after: articles still to screen, and articles waiting in or planned for QC.</p>' : "") +
        '<div class="ls3-row"><button type="button" class="btn" data-ls3go="1">Allocate</button><button type="button" class="btn outline" data-ls3no="1">Cancel</button></div>';
      const done = v => { d.close(); resolve(v); };
      d.onclick = e => { if (e.target.closest("[data-ls3go]")) done(true); else if (e.target.closest("[data-ls3no]")) done(false); };
      d.oncancel = e => { e.preventDefault(); done(false); };
      d.showModal(); const go = d.querySelector("[data-ls3go]"); if (go) go.focus();
    });
  }

  // ---------------------------------------------------------------- repository and lifecycle board
  const ROW = 44, PAGE = 200;
  const COLUMNS = [
    { id:"pmid", label:"PMID", w:"96px", get:r => E(r.articleId) },
    { id:"title", label:"Title", w:"minmax(240px,3fr)", get:r => '<span class="ls3-t">' + E(r.title || "") + "</span>" },
    { id:"client", label:"Client", w:"minmax(110px,1fr)", get:r => E(r.client) },
    { id:"molecules", label:"Molecules", w:"minmax(110px,1fr)", get:r => E((r.molecules || []).join(", ")) },
    { id:"state", label:"Workflow state", w:"150px", get:r => '<span class="ls3-st ls3-' + E(r.state) + '">' + E(stateLabel(r.state)) + "</span>" },
    { id:"owner", label:"With", w:"minmax(100px,1fr)", get:r => E(who(r.owner)) },
    { id:"decision", label:"Decision", w:"minmax(120px,1fr)", get:r => E(r.decision ? DECISIONS[r.decision.value] || r.decision.value : "") },
    { id:"added", label:"Added", w:"104px", get:r => E(String(r.added || "").slice(0, 10)) },
    { id:"published", label:"Published", w:"104px", get:r => E(r.published || "") },
    { id:"journal", label:"Journal", w:"minmax(120px,1fr)", get:r => E(r.journal || "") },
    { id:"dueAt", label:"Due", w:"104px", get:r => E(String(r.dueAt || "").slice(0, 10)) },
    { id:"qcRounds", label:"QC rounds", w:"84px", get:r => r.qcRounds ? E(String(r.qcRounds)) : "" },
    { id:"signed", label:"Signed", w:"70px", get:r => r.signed ? "Yes" : "" },
  ];
  const DEFAULT_COLS = ["pmid", "title", "client", "state", "owner", "decision", "added"];
  const repo = {
    open:false, view:"table", filters:{ q:"", state:"", client:"", sort:"newest" }, total:0, rows:[], pages:new Set(), loading:new Set(), gen:0,
    cols() { const c = store.get("ls3.cols", DEFAULT_COLS).filter(id => COLUMNS.some(x => x.id === id)); return c.length ? c : DEFAULT_COLS; },
    query(extra) { const p = new URLSearchParams(); for (const [k, v] of Object.entries({ ...this.filters, ...extra })) if (v) p.set(k, v); return p.toString(); },
    reload() { this.gen++; this.rows = []; this.pages = new Set(); this.loading = new Set(); this.total = 0; if (this.view === "board") loadBoard(); else { loadPage(0); } },
  };
  async function loadPage(n) {
    if (repo.pages.has(n) || repo.loading.has(n)) return; repo.loading.add(n); const gen = repo.gen;
    try {
      const r = await getJson("/api/v3/reviews?" + repo.query({ limit:String(PAGE), cursor:n ? "o" + (n * PAGE).toString(36) : "" }));
      if (gen !== repo.gen) return; repo.total = r.total; r.items.forEach((x, i) => { repo.rows[n * PAGE + i] = x; }); repo.pages.add(n); repo.counts = r.counts; drawCounts(); drawRows();
    } catch (e) { if (gen === repo.gen) { const b = byId("ls3body"); if (b) b.innerHTML = '<div class="ls3-empty">' + E(e.message) + "</div>"; } }
    finally { repo.loading.delete(n); }
  }
  function drawCounts() {
    const c = repo.counts || {}, box = byId("ls3counts"); if (!box) return; const all = Object.values(c).reduce((x, y) => x + y, 0);
    box.innerHTML = '<button type="button" class="ls3-chip' + (!repo.filters.state ? " on" : "") + '" data-ls3state="">All <b>' + all + "</b></button>" + STATES.map(([s, l]) => '<button type="button" class="ls3-chip' + (repo.filters.state === s ? " on" : "") + '" data-ls3state="' + s + '">' + E(l) + " <b>" + (c[s] || 0) + "</b></button>").join("");
  }
  function gridCols() { return repo.cols().map(id => COLUMNS.find(c => c.id === id).w).join(" "); }
  function drawHead() { const h = byId("ls3head"); if (!h) return; h.style.gridTemplateColumns = gridCols(); h.innerHTML = repo.cols().map(id => '<div role="columnheader">' + E(COLUMNS.find(c => c.id === id).label) + "</div>").join(""); }
  function drawRows() {
    const sc = byId("ls3scroll"), body = byId("ls3body"); if (!sc || !body || repo.view !== "table") return;
    body.style.height = Math.max(1, repo.total) * ROW + "px";
    if (repo.pages.size && !repo.total) { body.innerHTML = '<div class="ls3-empty">No articles match these filters.</div>'; return; }
    const first = Math.max(0, Math.floor(sc.scrollTop / ROW) - 10), last = Math.min(repo.total, Math.ceil((sc.scrollTop + sc.clientHeight) / ROW) + 10), cols = repo.cols().map(id => COLUMNS.find(c => c.id === id)), tpl = gridCols();
    let html = "";
    for (let i = first; i < last; i++) {
      const r = repo.rows[i];
      if (!r) { loadPage(Math.floor(i / PAGE)); html += '<div class="ls3-tr ls3-wait" style="top:' + (i * ROW) + 'px;grid-template-columns:' + tpl + '"><div>Loading…</div></div>'; continue; }
      html += '<div class="ls3-tr" role="row" tabindex="0" data-ls3open="' + E(r.id) + '" data-ls3i="' + i + '" style="top:' + (i * ROW) + 'px;grid-template-columns:' + tpl + '">' + cols.map(c => '<div role="cell">' + c.get(r) + "</div>").join("") + "</div>";
    }
    body.innerHTML = html;
  }
  async function loadBoard() {
    const b = byId("ls3board"); if (!b) return; const gen = repo.gen; b.innerHTML = '<div class="ls3-empty">Loading the board…</div>';
    try {
      const r = await getJson("/api/v3/board?" + repo.query({ state:"", limit:"30" })); if (gen !== repo.gen) return;
      repo.counts = Object.fromEntries(r.columns.map(c => [c.state, c.total])); drawCounts();
      b.innerHTML = r.columns.map(c => '<section class="ls3-col" aria-label="' + E(stateLabel(c.state)) + '"><header><span class="ls3-st ls3-' + E(c.state) + '">' + E(stateLabel(c.state)) + "</span><b>" + c.total + "</b></header>" +
        (c.items.length ? c.items.map(x => '<button type="button" class="ls3-card" data-ls3open="' + E(x.id) + '"><span class="ls3-t">' + E(x.title || "PMID " + x.articleId) + '</span><span class="sub">PMID ' + E(x.articleId) + " · " + E(x.client) + (x.owner ? " · " + E(who(x.owner)) : "") + "</span>" + (x.decision ? '<span class="sub">' + E(DECISIONS[x.decision.value] || x.decision.value) + "</span>" : "") + "</button>").join("") : '<div class="sub ls3-none">None</div>') +
        (c.total > c.items.length ? '<button type="button" class="linkbtn" data-ls3all="' + E(c.state) + '">Show all ' + c.total + " in the table</button>" : "") + "</section>").join("");
    } catch (e) { if (gen === repo.gen) b.innerHTML = '<div class="ls3-empty">' + E(e.message) + "</div>"; }
  }
  function drawView() {
    const t = byId("ls3table"), b = byId("ls3board"); if (!t || !b) return; t.hidden = repo.view !== "table"; b.hidden = repo.view !== "board";
    byId("ls3dlg").querySelectorAll("[data-ls3view]").forEach(x => x.setAttribute("aria-pressed", String(x.dataset.ls3view === repo.view)));
    const cb = byId("ls3colsbox"); if (cb) cb.hidden = repo.view !== "table";
  }
  function viewsGet() { return store.get("ls3.views", []); }
  function drawViews() { const s = byId("ls3views"); if (!s) return; s.innerHTML = '<option value="">Saved views…</option>' + viewsGet().map((v, i) => '<option value="' + i + '">' + E(v.name) + "</option>").join(""); }
  function openRepo(view) {
    if (!on()) { if (typeof message === "function") message("The 3.0 workspace is switched off in Settings → Feature flags.", true); return; }
    let d = byId("ls3dlg");
    if (!d) {
      d = document.createElement("dialog"); d.id = "ls3dlg"; d.className = "ls3-dlg ls3-repo"; d.setAttribute("aria-label", "Repository");
      const clients = ((D() && D().clients) || []).map(c => c.name).sort();
      d.innerHTML = '<div class="ls3-bar"><h2>Repository</h2><input type="search" id="ls3q" placeholder="Title or PMID" aria-label="Search title or PMID"><select id="ls3client" aria-label="Client"><option value="">All clients</option>' + clients.map(n => "<option>" + E(n) + "</option>").join("") + '</select><select id="ls3sort" aria-label="Order"><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="due">Due date</option><option value="title">Title A to Z</option></select>' +
        '<span class="ls3-seg" role="group" aria-label="View"><button type="button" class="btn outline sm" data-ls3view="table">Table</button><button type="button" class="btn outline sm" data-ls3view="board">Board</button></span>' +
        '<details class="ls3-menu" id="ls3colsbox"><summary class="btn outline sm">Columns</summary><div>' + COLUMNS.map(c => '<label class="check"><input type="checkbox" data-ls3col="' + c.id + '"> ' + E(c.label) + "</label>").join("") + '</div></details>' +
        '<select id="ls3views" aria-label="Saved views"></select><button type="button" class="btn outline sm" id="ls3save">Save view</button>' + (isManager() ? '<button type="button" class="btn outline sm" id="ls3check">Workflow check</button>' : "") +
        '<button type="button" class="btn outline sm" id="ls3close" aria-label="Close" title="Close (Esc)">✕</button></div><div id="ls3counts" class="ls3-counts"></div><div id="ls3check" hidden></div>' +
        '<div id="ls3table" role="table" aria-label="Articles"><div id="ls3head" class="ls3-th" role="row"></div><div id="ls3scroll" class="ls3-scroll"><div id="ls3body" class="ls3-body" role="rowgroup"></div></div></div><div id="ls3board" class="ls3-board" hidden></div>';
      document.body.appendChild(d);
      let qt = 0; byId("ls3q").addEventListener("input", e => { clearTimeout(qt); qt = setTimeout(() => { repo.filters.q = e.target.value.trim(); repo.reload(); }, 250); });
      byId("ls3client").addEventListener("change", e => { repo.filters.client = e.target.value; repo.reload(); });
      byId("ls3sort").addEventListener("change", e => { repo.filters.sort = e.target.value; repo.reload(); });
      byId("ls3scroll").addEventListener("scroll", () => requestAnimationFrame(drawRows), { passive:true });
      byId("ls3views").addEventListener("change", e => { const v = viewsGet()[Number(e.target.value)]; if (!v) return; repo.filters = { ...repo.filters, ...v.filters }; repo.view = v.view || "table"; if (v.cols) store.set("ls3.cols", v.cols); syncControls(); drawHead(); drawView(); repo.reload(); });
      byId("ls3save").addEventListener("click", () => { const name = prompt("Name this view (its filters, order, columns and table or board):"); if (!name) return; const all = viewsGet().filter(v => v.name !== name.trim()); all.push({ name:name.trim().slice(0, 60), filters:{ ...repo.filters }, view:repo.view, cols:repo.cols() }); store.set("ls3.views", all.slice(-20)); drawViews(); });
      d.addEventListener("change", e => { const c = e.target.closest("[data-ls3col]"); if (!c) return; let cols = repo.cols().filter(x => x !== c.dataset.ls3col); if (c.checked) cols = COLUMNS.map(x => x.id).filter(id => cols.includes(id) || id === c.dataset.ls3col); store.set("ls3.cols", cols.length ? cols : DEFAULT_COLS); drawHead(); drawRows(); });
      d.addEventListener("click", e => {
        const t = e.target;
        if (t.closest("#ls3close")) { d.close(); return; }
        const v = t.closest("[data-ls3view]"); if (v) { repo.view = v.dataset.ls3view; store.set("ls3.view", repo.view); drawView(); repo.reload(); return; }
        const s = t.closest("[data-ls3state]"); if (s) { repo.filters.state = s.dataset.ls3state; if (repo.view === "board" && s.dataset.ls3state) repo.view = "table"; drawView(); repo.reload(); return; }
        const all = t.closest("[data-ls3all]"); if (all) { repo.filters.state = all.dataset.ls3all; repo.view = "table"; drawView(); repo.reload(); return; }
        if (t.closest("#ls3check")) { runCheck(); return; }
        const o = t.closest("[data-ls3open]"); if (o) openFromRepo(o.dataset.ls3open);
      });
      d.addEventListener("keydown", e => {
        const row = e.target.closest && e.target.closest(".ls3-tr"); if (!row) return;
        if (e.key === "Enter") { e.preventDefault(); openFromRepo(row.dataset.ls3open); }
        else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const i = Number(row.dataset.ls3i) + (e.key === "ArrowDown" ? 1 : -1), sc = byId("ls3scroll"); if (i < 0 || i >= repo.total) return; if (i * ROW < sc.scrollTop || (i + 1) * ROW > sc.scrollTop + sc.clientHeight) { sc.scrollTop = Math.max(0, i * ROW - sc.clientHeight / 2); drawRows(); } const n = byId("ls3body").querySelector('[data-ls3i="' + i + '"]'); if (n) n.focus(); }
      });
      d.addEventListener("close", () => { repo.open = false; });
    }
    repo.view = view || store.get("ls3.view", "table"); repo.open = true; syncControls(); drawViews(); drawHead(); drawView(); if (!d.open) d.showModal(); repo.reload(); byId("ls3q").focus();
  }
  function syncControls() {
    const q = byId("ls3q"); if (!q) return; q.value = repo.filters.q || ""; byId("ls3client").value = repo.filters.client || ""; byId("ls3sort").value = repo.filters.sort || "newest";
    const cols = repo.cols(); byId("ls3dlg").querySelectorAll("[data-ls3col]").forEach(c => { c.checked = cols.includes(c.dataset.ls3col); });
  }
  function openFromRepo(id) {
    const items = (D() && D().assignments) || [];
    if (!items.some(a => a.id === id)) { if (typeof message === "function") message("This article is not loaded on this page yet. Refresh the page and try again.", true); return; }
    rvIds = repo.view === "table" ? repo.rows.filter(Boolean).map(r => r.id) : [...byId("ls3board").querySelectorAll("[data-ls3open]")].map(x => x.dataset.ls3open);
    openReview(id);
  }
  async function runCheck() {
    const box = byId("ls3check"); if (!box) return; if (!box.hidden && box.dataset.done) { box.hidden = true; return; }
    box.hidden = false; box.className = "ls3-check"; box.innerHTML = '<div class="sub">Checking every article’s workflow fields…</div>';
    try {
      const r = await getJson("/api/v3/lifecycle-check?days=7"); box.dataset.done = "1";
      const RULES = { status_awaiting_qc_without_pending_qc:"Shows “Awaiting QC” but nothing is waiting in QC", status_qc_returned_without_returned_qc:"Shows “QC returned” but QC did not return it", qc_pending_without_reviewer:"Waiting in QC with no QC reviewer", complete_with_qc_pending:"Marked complete while QC is still pending", qc_stage_without_pending_qc:"At the QC stage with no pending QC", medical_review_without_reviewer:"Routed to medical review with no medical reviewer", complete_without_decision:"Marked complete with no decision", unknown_decision_value:"Has a decision LiteraSift does not recognise", no_client:"Has no client" };
      const issues = Object.entries(r.issues || {}).sort((a, b) => b[1] - a[1]), unexpected = (r.events && r.events.unexpected) || [];
      box.innerHTML = '<div class="ls3-row"><b>' + (r.issueTotal ? r.issueTotal + " field combination" + (r.issueTotal === 1 ? "" : "s") + " disagree" + (r.issueTotal === 1 ? "s" : "") : "Every article’s workflow fields agree") + '</b><span class="sub">' + (r.events ? r.events.total + " workflow changes recorded in the last 7 days, " + unexpected.length + " not expected by the workflow" : "") + ". Nothing is changed by this check.</span></div>" +
        (issues.length ? "<ul>" + issues.map(([rule, n]) => { const ex = (r.examples || []).filter(x => x.rule === rule).slice(0, 6); return "<li><b>" + n + "</b> " + E(RULES[rule] || rule) + (ex.length ? ': <span class="sub">' + ex.map(x => '<button type="button" class="linkbtn" data-ls3open="' + E(x.id) + '">PMID ' + E(x.pmid) + "</button>").join(", ") + "</span>" : "") + "</li>"; }).join("") + "</ul>" : "") +
        (unexpected.length ? '<details><summary>Unexpected moves (' + unexpected.length + ')</summary><ul>' + unexpected.slice(0, 30).map(x => "<li>" + E(time(x.at)) + " · " + E(x.entity) + " " + E(x.entityId) + ": " + E(stateLabel(x.from)) + " → " + E(stateLabel(x.to)) + (x.actor ? " by " + E(who(x.actor)) : "") + "</li>").join("") + "</ul></details>" : "");
    } catch (e) { box.innerHTML = '<div class="sub">' + E(e.message) + "</div>"; }
  }

  // Top bar button and command palette actions.
  function addTopButton() {
    if (byId("ls3repobtn") || !byId("cmdkbtn")) return; const b = document.createElement("button"); b.type = "button"; b.id = "ls3repobtn"; b.className = "btn outline sm"; b.textContent = "Repository"; b.title = "Every article you can see, as a table or a board by workflow state";
    b.addEventListener("click", () => openRepo()); byId("cmdkbtn").insertAdjacentElement("beforebegin", b);
  }
  function syncTop() { addTopButton(); const b = byId("ls3repobtn"); if (b) b.hidden = !on(); }
  setInterval(syncTop, 2000); document.addEventListener("DOMContentLoaded", syncTop); syncTop();

  if (typeof window.cmdBuild === "function") {
    const baseBuild = window.cmdBuild;
    window.cmdBuild = function (q) {
      const out = baseBuild.apply(this, arguments); if (!on()) return out;
      const t = String(q || "").trim().toLowerCase(), has = x => !t || x.toLowerCase().includes(t), d = byId("dialog");
      const acts = [["Open the repository", () => openRepo("table")], ["Open the workflow board", () => openRepo("board")]];
      if (isManager()) acts.push(["Check workflow consistency", () => { openRepo("table"); setTimeout(runCheck, 50); }]);
      if (d && d.open) acts.push(["Toggle focus mode", toggleFocus]);
      const extra = acts.filter(a => has(a[0])).map(a => ({ g:"Action", label:a[0], run:a[1] }));
      return extra.concat(out).slice(0, 16);
    };
  }
  window.ls3 = { openRepo, toggleFocus, confirmAllocation };
}

export const WORKBENCH_SCRIPT = "(" + workbenchClient.toString() + ")();";

export const WORKBENCH_CSS = [
  ".ls3-tools{display:inline-flex;gap:6px;align-items:center;margin-left:auto}#rvnav h2{margin-right:0!important}",
  ".ls3-tabs{display:flex;gap:4px;overflow-x:auto;padding:4px 0 8px;border-bottom:1px solid var(--border);margin-bottom:8px}",
  ".ls3-tab{display:inline-flex;align-items:center;border:1px solid var(--border);border-radius:var(--ls-radius-sm,8px);background:var(--card);white-space:nowrap;flex:none}",
  ".ls3-tab.on{border-color:var(--primary);background:var(--brand-soft)}.ls3-tab button{border:0;background:none;padding:4px 8px;font-size:12.5px;cursor:pointer;color:inherit}.ls3-tab .ls3-x{padding:4px 7px;color:var(--muted)}",
  ".ls3-dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--amber);margin-right:5px;vertical-align:middle}",
  ".ls3-draft{border:1px solid var(--blue,#2f6fb5);background:var(--blue-soft);border-radius:10px;padding:8px 10px;margin:0 0 10px;font-size:13.5px;display:flex;gap:8px;flex-wrap:wrap;align-items:center}.ls3-draft.warn{border-color:var(--amber);background:var(--amber-soft)}",
  ".ls3-split{cursor:col-resize;border-radius:6px;background:linear-gradient(90deg,transparent 4px,var(--border) 4px,var(--border) 6px,transparent 6px);align-self:stretch;min-height:120px}.ls3-split:hover,.ls3-split:focus-visible{background:linear-gradient(90deg,transparent 3px,var(--primary) 3px,var(--primary) 7px,transparent 7px);outline:none}",
  "#dialog.ls3-focus{width:100vw!important;max-width:100vw!important;height:100vh;max-height:100vh!important;margin:0;border-radius:0}#dialog.ls3-focus #detail{max-height:none!important}",
  ".ls3-pdf iframe{width:100%;height:68vh;border:1px solid var(--border);border-radius:8px;background:#fff}#dialog.ls3-focus .ls3-pdf iframe{height:80vh}",
  ".ls3-dlg{border:1px solid var(--border);border-radius:14px;padding:18px 20px;width:min(760px,96vw)}.ls3-dlg::backdrop{background:#0d151a66}.ls3-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:12px}",
  ".ls3-alloc td.n{text-align:right;font-variant-numeric:tabular-nums}.ls3-over td{background:var(--red-soft,#fde8e8)}.ls3-warn{color:var(--red)}",
  ".ls3-repo{width:min(1400px,98vw);height:92vh;max-height:92vh;display:flex;flex-direction:column;gap:8px}.ls3-repo[open]{display:flex}",
  ".ls3-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.ls3-bar h2{margin:0 8px 0 0}.ls3-bar input[type=search]{flex:1 1 200px;min-width:160px}.ls3-bar #ls3close{margin-left:auto}",
  ".ls3-seg{display:inline-flex}.ls3-seg .btn{border-radius:0}.ls3-seg .btn:first-child{border-radius:8px 0 0 8px}.ls3-seg .btn:last-child{border-radius:0 8px 8px 0}.ls3-seg [aria-pressed=true]{background:var(--brand-soft);font-weight:600}",
  ".ls3-menu{position:relative}.ls3-menu>div{position:absolute;z-index:5;top:calc(100% + 4px);left:0;background:var(--card);border:1px solid var(--border);border-radius:10px;padding:8px 12px;min-width:200px;box-shadow:0 10px 24px -12px #0005}",
  ".ls3-counts{display:flex;gap:6px;flex-wrap:wrap}.ls3-chip{border:1px solid var(--border);background:var(--card);border-radius:999px;padding:3px 10px;font-size:12.5px;cursor:pointer;color:inherit}.ls3-chip.on{background:var(--brand-soft);border-color:var(--primary)}",
  "#ls3table{display:flex;flex-direction:column;min-height:0;flex:1;border:1px solid var(--border);border-radius:10px;overflow:hidden}#ls3table[hidden]{display:none}",
  ".ls3-th{display:grid;gap:0;font-size:12px;font-weight:600;color:var(--muted);background:var(--accent);border-bottom:1px solid var(--border)}.ls3-th>div,.ls3-tr>div{padding:0 10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;line-height:" + 44 + "px}.ls3-th>div{line-height:34px}",
  ".ls3-scroll{overflow:auto;flex:1;min-height:0;position:relative}.ls3-body{position:relative}.ls3-tr{position:absolute;left:0;right:0;height:44px;display:grid;border-bottom:1px solid var(--border);font-size:13.5px;cursor:pointer}.ls3-tr:hover,.ls3-tr:focus-visible{background:var(--brand-soft);outline:none}.ls3-wait{color:var(--muted);cursor:default}",
  ".ls3-st{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;line-height:1.6;background:var(--accent)}.ls3-qc_pending,.ls3-qc_returned{background:var(--amber-soft);color:var(--amber)}.ls3-medical_review{background:var(--blue-soft);color:var(--blue)}.ls3-closed{background:var(--green-soft);color:var(--green)}.ls3-full_text_needed{background:var(--red-soft);color:var(--red)}",
  ".ls3-board{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(230px,1fr);gap:10px;overflow:auto;flex:1;min-height:0}.ls3-board[hidden]{display:none}",
  ".ls3-col{background:var(--accent);border-radius:12px;padding:8px;display:flex;flex-direction:column;gap:6px;overflow:auto;min-height:0}.ls3-col header{display:flex;justify-content:space-between;align-items:center;position:sticky;top:-8px;background:var(--accent);padding:2px 0 4px}",
  ".ls3-card{display:flex;flex-direction:column;gap:2px;text-align:left;border:1px solid var(--border);background:var(--card);border-radius:10px;padding:8px 10px;cursor:pointer;color:inherit;font:inherit}.ls3-card:hover,.ls3-card:focus-visible{border-color:var(--primary)}",
  ".ls3-card .ls3-t{font-size:13.5px;font-weight:600;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.ls3-none{padding:6px}.ls3-empty{padding:20px;color:var(--muted)}",
  ".ls3-check{border:1px solid var(--blue,#2f6fb5);background:var(--blue-soft);border-radius:10px;padding:8px 12px;font-size:13.5px;max-height:30vh;overflow:auto}.ls3-check ul{margin:6px 0 0;padding-left:18px}",
  "@media (max-width:760px){.ls3-repo{width:100vw;height:100vh;max-height:100vh;border-radius:0;padding:12px}.ls3-tools #ls3focus{display:none}}",
  "@media (prefers-reduced-motion:reduce){.ls3-tr,.ls3-card{transition:none}}",
].join("");
