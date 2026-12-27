// The Full Text tab (pilot, flag fulltext_wait): everything that waits for its full text, by client, oldest first.
//
// Runs inside the full app after the other scripts. Sent to the browser as source text: it must not use anything from this module's scope.
export function fulltextClient() {
  "use strict";
  const TAB = "Full Text", byId = id => document.getElementById(id), plural = (n, one, many) => n + " " + (n === 1 ? one : many || one + "s");
  const view = { rows:null, days:5, show:"all", client:"", mols:"", q:"", err:"", busy:{}, note:{}, loading:false };
  const isManager = () => data.viewer.role === "manager";

  async function load() {
    if (view.loading) return; view.loading = true;
    try { const r = await api("fulltext-wait", {}); view.rows = r.rows; view.days = r.days; view.err = ""; } catch (e) { view.err = e.message; }
    view.loading = false; paint();
  }
  const visible = () => { const q = view.q.trim().toLowerCase(), me = data.viewer.email;
    return (view.rows || []).filter(r => (view.show !== "mine" || r.owner === me) && (view.show !== "late" || r.overdue) && (!view.client || (r.client || "none") === view.client) && QF.molsOk(r.molecules, view.mols)
      && (!q || [r.title, r.pmid, r.doi, r.journal, r.clientName, r.ownerName].concat(r.molecules).join(" ").toLowerCase().includes(q))); };
  const HELD = { signed:"The full text is stored, but the decision is signed. A manager must supersede the signature first.", disputed:"The full text is stored. The decision is with an adjudicator.",
    stored_before:"A full text was already stored when this was requested. Upload the version you need, or open the article to decide." };
  molScope.ft = { get:() => view.mols, set:v => { view.mols = v; }, draw:() => paint() };
  function card(r) {
    const doi = r.doi ? "https://doi.org/" + encodeURI(r.doi) : "", busy = view.busy[r.id], left = r.daysLeft, tone = r.overdue ? "late" : left <= 0 ? "today" : left <= 1 ? "soon" : "ok";
    const due = r.overdue ? plural(Math.max(1, Math.abs(left)), "working day") + " late" : left <= 0 ? "due today" : plural(left, "working day") + " left";
    return '<article class="acard ftw' + (r.overdue ? " r-red" : left <= 1 ? " r-amber" : "") + '"><div class="ac-main"><div class="ac-title">' + esc(r.title) + '</div>' +
      '<div class="ac-meta">' + [r.journal, r.date, "PMID " + r.pmid].filter(Boolean).map(esc).join(" · ") + '</div>' +
      '<div class="ftw-line"><b>Waiting ' + plural(r.ageDays, "day") + '</b><span class="irdpill t-' + tone + '">Due ' + esc(r.due) + " · " + due + '</span><span class="sub">' + (r.owner ? "With " + esc(r.ownerName) : "No owner") +
      (r.screenerName && r.screenerName !== r.ownerName ? " · for " + esc(r.screenerName) : "") + "</span></div>" +
      '<div class="ac-chips">' + r.molecules.map(m => '<span class="badge mol">' + esc(m) + "</span>").join("") + "</div>" +
      (r.note ? '<div class="sub">Note: ' + esc(r.note) + "</div>" : "") + (r.held ? '<div class="ftw-held">' + esc(HELD[r.held] || "") + "</div>" : "") +
      '<div class="sub" role="status">' + esc(view.note[r.id] || (r.fullTextStatus && !r.held ? "Automatic search: " + r.fullTextStatus : "")) + "</div></div>" +
      '<div class="ac-side ftw-act"><label class="btn sm' + (busy ? " off" : "") + '">' + (busy === "upload" ? "Uploading…" : "Upload file") + '<input class="ftw-file" type="file" accept=".pdf,.xml,application/pdf" data-ftwfile="' + esc(r.id) + '"' + (busy ? " disabled" : "") + ' aria-label="Upload the full text of PMID ' + esc(r.pmid) + '"></label>' +
      '<button type="button" class="btn outline sm" data-ftwget="' + esc(r.id) + '"' + (busy ? " disabled" : "") + ">" + (busy === "get" ? "Searching…" : "Search again") + "</button>" +
      (doi ? '<a class="btn outline sm" target="_blank" rel="noopener" href="' + esc(doi) + '">Publisher page</a>' : '<a class="btn outline sm" target="_blank" rel="noopener" href="https://pubmed.ncbi.nlm.nih.gov/' + encodeURIComponent(r.pmid) + '/">PubMed</a>') +
      '<button type="button" class="btn outline sm" data-review="' + esc(r.id) + '">Open</button></div></article>';
  }
  function whoSelect(id) {
    const c = (data.clients || []).find(x => x.id === id); if (!isManager() || !c) return "";
    return '<label class="ftw-who"><span class="sub">Full texts found by</span><select data-ftwwho="' + esc(id) + '" aria-label="Who finds full texts for ' + esc(c.name) + '"><option value="">the screener</option>' +
      (data.people || []).map(p => '<option value="' + esc(p.email) + '"' + (p.email === c.retrievalPerson ? " selected" : "") + ">" + esc(p.name || p.email) + "</option>").join("") + "</select></label>";
  }
  function paint() {
    const box = byId("ftwbox"); if (!box) return;
    if (view.err) { box.innerHTML = '<div class="empty" role="alert">' + esc(view.err) + "</div>"; return; }
    if (!view.rows) { box.innerHTML = '<div class="skel"></div>'; return; }
    const me = data.viewer.email, all = view.rows, late = all.filter(r => r.overdue).length, mine = all.filter(r => r.owner === me).length, list = visible(), groups = new Map();
    for (const r of list) { const k = r.client || "none"; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
    const order = [...groups].sort((a, b) => a[1][0].start.localeCompare(b[1][0].start)), clients = new Map(all.map(r => [r.client || "none", r.clientName || "No client"]));
    const chip = (k, label, n) => '<button type="button" class="fchip' + (view.show === k ? " on" : "") + '" data-ftwshow="' + k + '" aria-pressed="' + (view.show === k) + '">' + label + " " + n + "</button>";
    const typing = document.activeElement && document.activeElement.id === "ftwq", at = typing ? document.activeElement.selectionStart : 0;
    box.innerHTML = '<div class="ftw-bar"><div class="fbar">' + chip("all", "All", all.length) + chip("mine", "With me", mine) + chip("late", "Overdue", late) + "</div>" +
      '<input id="ftwq" type="search" placeholder="Search title, PMID, DOI, molecule" aria-label="Search" value="' + esc(view.q) + '">' +
      (clients.size > 1 ? '<select id="ftwclient" aria-label="Client"><option value="">All clients</option>' + [...clients].map(([k, n]) => '<option value="' + esc(k) + '"' + (k === view.client ? " selected" : "") + ">" + esc(n) + "</option>").join("") + "</select>" : "") +
      '<button type="button" class="btn outline sm" data-ftwcsv="1"' + (list.length ? "" : " disabled") + ">Retrieval list (CSV)</button></div>" + molStrip("ft", molCount(all.filter(r => (view.show !== "mine" || r.owner === me) && (view.show !== "late" || r.overdue) && (!view.client || (r.client || "none") === view.client)).map(r => r.molecules)), view.mols) +
      (list.length ? order.map(([k, rows]) => { const l = rows.filter(r => r.overdue).length; return '<section class="ftw-g"><div class="ftw-h"><h3>' + esc(rows[0].clientName || "No client") + ' <span class="sub">' + rows.length + " waiting" + (l ? ' · <b class="ftw-late">' + l + " overdue</b>" : "") + "</span></h3>" + whoSelect(k) + "</div>" +
        '<div class="acards flat">' + rows.map(card).join("") + "</div></section>"; }).join("") : '<div class="empty">' + (all.length ? "Nothing matches. Clear the search or the filter." : "No article is waiting for its full text.") + "</div>") +
      '<p class="sub">When the text is stored, the article goes back to its screener marked “Full text arrived”. Each wait has ' + plural(view.days, "working day") + " from the day it was requested" + (isManager() ? "; change this under Clients, Timelines, or per molecule" : "") + ".</p>";
    if (typing) { const i = byId("ftwq"); i.focus(); i.setSelectionRange(at, at); }
  }
  // After a text arrives the whole page has changed: queue, counts and this list.
  async function after(r, res, words) {
    delete view.busy[r.id];
    if (res.returned) { message("Full text added. The article is back with " + (r.screenerName || "its screener") + " for screening."); await refresh(); return; }
    view.note[r.id] = words; await load();
  }
  const base64 = buf => { let s = ""; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); return btoa(s); };
  const row = id => (view.rows || []).find(r => r.id === id);
  const failed = (r, e) => { delete view.busy[r.id]; view.note[r.id] = e.message; paint(); message(e.message, true); };
  document.addEventListener("click", e => {
    const t = e.target.closest && e.target.closest("[data-ftwshow],[data-ftwget],[data-ftwcsv]"); if (!t || !byId("ftwbox")) return;
    if (t.dataset.ftwshow) { view.show = t.dataset.ftwshow; paint(); return; }
    if (t.dataset.ftwcsv) { exportList(); return; }
    const r = row(t.dataset.ftwget); if (!r || view.busy[r.id]) return;
    view.busy[r.id] = "get"; paint();
    api("article-evidence", { pmid:r.pmid }).then(x => after(r, x, x.fullText ? "A full text is stored." : "Not found: " + (x.fullTextStatus || "no open copy") + ".")).catch(x => failed(r, x));
  });
  document.addEventListener("change", e => {
    const t = e.target; if (!t.dataset) return;
    if (t.id === "ftwclient") { view.client = t.value; view.mols = ""; paint(); return; }
    if (t.dataset.ftwwho !== undefined) { t.disabled = true; api("client-auto", { client:t.dataset.ftwwho, retrievalPerson:t.value }).then(() => { message("Saved."); return refresh(); }).catch(x => { t.disabled = false; message(x.message, true); paint(); }); return; }
    if (!t.dataset.ftwfile || !t.files[0]) return;
    const r = row(t.dataset.ftwfile), file = t.files[0]; if (!r || view.busy[r.id]) return;
    if (file.size > 20000000) { failed(r, new Error("That file is larger than 20 MB.")); return; }
    view.busy[r.id] = "upload"; paint();
    file.arrayBuffer().then(b => api("fulltext-upload", { pmid:r.pmid, base64:base64(b) })).then(x => after(r, x, "Full text added.")).catch(x => failed(r, x));
  });
  document.addEventListener("input", e => { if (e.target.id === "ftwq") { view.q = e.target.value; paint(); } });
  function exportList() {
    const cell = v => { const s = String(v == null ? "" : v); return '"' + (/^[=+@\-]/.test(s) ? "'" + s : s).split('"').join('""') + '"'; };
    const rows = [["PMID", "Title", "Journal", "Date", "DOI link", "Access", "Automatic search", "Client", "Molecules", "Owner", "Screener", "Waiting since", "Days waiting", "Due", "Overdue", "Note"]].concat(visible().map(r =>
      [r.pmid, r.title, r.journal, r.date, r.doi ? "https://doi.org/" + r.doi : "", r.oaStatus, r.fullTextStatus, r.clientName, r.molecules.join("; "), r.ownerName, r.screenerName, r.start, r.ageDays, r.due, r.overdue ? "Yes" : "No", r.note]));
    const a = document.createElement("a"), nl = String.fromCharCode(13, 10); a.href = URL.createObjectURL(new Blob([rows.map(r => r.map(cell).join(",")).join(nl)], { type:"text/csv" }));
    a.download = "literasift-full-text-list.csv"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); message(plural(rows.length - 1, "article") + " listed.");
  }
  const base = window.render;
  window.render = function () { const r = base.apply(this, arguments); if (tab === TAB && byId("ftwbox")) { paint(); load(); } return r; };
}
export const FULLTEXT_SCRIPT = "(" + fulltextClient.toString() + ")();";
export const FULLTEXT_CSS = [
  ".ftw-bar{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:0 0 16px}.ftw-bar .fbar{margin:0}.ftw-bar input[type=search]{flex:1 1 220px;min-width:0;max-width:420px}.ftw-bar select{width:auto;max-width:100%}",
  ".ftw-g{border:0;background:none;box-shadow:none;margin:0 0 24px;overflow:visible}.ftw-h{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;justify-content:space-between;margin:0 0 8px}.ftw-h h3{margin:0}.ftw-late{color:var(--red)}",
  ".ftw-h .ftw-who{display:flex;flex-direction:row;align-items:center;gap:8px;margin:0}.ftw-who select{width:auto;max-width:220px}.ftw-line{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;margin:8px 0}.ftw-held{margin:6px 0;color:var(--fg)}",
  ".ftw-file{position:absolute;inset:0;opacity:0;cursor:pointer;width:100%;height:100%}.ftw-act label.btn{position:relative;overflow:hidden;cursor:pointer}.ftw-act label.btn:focus-within{outline:2px solid var(--primary);outline-offset:2px}.ftw-act .off{opacity:.6}",
  ".acard.ftw{align-items:flex-start}.ftw .ftw-act{display:grid;gap:6px;justify-content:end;grid-auto-columns:140px}.ftw .ftw-act>.btn{width:100%;justify-content:center;text-align:center}",
  "html[data-mw] .ftw-bar{gap:8px}html[data-mw] .ftw-bar>*{flex:1 1 100%;max-width:none!important}html[data-mw] .ftw-bar :is(input,select,button,.fchip){min-height:44px}html[data-mw] .ftw-who{width:100%}html[data-mw] .ftw-who select{flex:1;min-height:44px;max-width:none}",
  "html[data-mw] .acard.ftw{display:grid!important;grid-template-columns:minmax(0,1fr);gap:10px;padding:12px 14px}html[data-mw] .acard.ftw .ac-side{display:grid;grid-template-columns:1fr 1fr;justify-content:stretch;gap:8px;width:100%;min-width:0}html[data-mw] .acard.ftw .ac-side>.btn{min-height:44px;width:100%;flex:none}",
].join("");
