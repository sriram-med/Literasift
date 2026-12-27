// The unassigned pool on the Allocation tab (pilot, flag allocation_engine): what waits for a person, why, and who would get it before anything is saved.
//
// Runs inside the full app after the other scripts. Sent to the browser as source text: it must not use anything from this module's scope.
export function allocationClient() {
  "use strict";
  const byId = id => document.getElementById(id), plural = (n, one, many) => n + " " + (n === 1 ? one : many || one + "s");
  const view = { r:null, err:"", busy:false, seq:0 };
  const on = () => data && data.viewer.role === "manager" && flagOnC("allocation_engine");
  async function load() {
    const seq = ++view.seq;
    try { const r = await api("allocation-pool", {}); if (seq !== view.seq) return; view.r = r; view.err = ""; } catch (e) { if (seq !== view.seq) return; view.err = e.message; }
    paint();
  }
  function paint() {
    const box = byId("poolbox"), r = view.r; if (!box) return;
    if (view.err) { box.innerHTML = '<div class="empty" role="alert">' + esc(view.err) + "</div>"; return; }
    if (!r) { box.innerHTML = '<div class="skel"></div>'; return; }
    const away = r.ownersAway.length ? '<p class="pool-note"><b>Molecule owners on leave:</b> ' + r.ownersAway.slice(0, 8).map(o => esc(o.name) + " (" + esc(o.molecule || o.client) + (o.until ? ", until " + esc(o.until) : "") + ")").join(", ") +
      (r.ownersAway.length > 8 ? " and " + (r.ownersAway.length - 8) + " more" : "") + ". Until they are back, new articles go to someone who is present, or wait here.</p>" : "";
    const groups = r.groups.map(g => '<li class="pool-g' + (g.ready ? "" : " stuck") + '"><b>' + esc(g.clientName) + "</b><span>" + plural(g.count, "article") + (g.overdue ? ' · <b class="pool-late">' + g.overdue + " overdue</b>" : g.oldestDue ? " · first due " + esc(g.oldestDue) : "") + "</span>" +
      '<span class="sub">' + (g.ready ? "Can be handed out now" : esc(g.reason)) + "</span></li>").join("");
    const people = r.people.map(p => { const full = p.after >= p.limit; return "<tr" + (p.gets ? ' class="gets"' : "") + '><th scope="row">' + esc(p.name) + (p.away ? ' <span class="badge">On leave' + (p.awayUntil ? " until " + esc(p.awayUntil) : "") + "</span>" : "") + '</th><td class="n">' + (p.gets ? "+" + p.gets : "0") + '</td><td class="n">' +
      (p.gets ? p.before + " → " + p.after : p.after) + " of " + p.limit + (full ? ' <span class="badge amber">Full</span>' : "") + '</td><td class="n">' + (p.late ? '<b class="pool-late">' + p.late + "</b>" : "0") + "</td></tr>"; }).join("");
    box.innerHTML = '<section class="panel pool"><div class="pool-h"><div><h3>Unassigned pool</h3><p class="sub">' + (r.total ? plural(r.total, "article") + (r.total === 1 ? " waits" : " wait") + " for a screener. " + (r.ready ? r.ready + " can be handed out now." : "Nobody can take them now.") : "Every article to screen has a person.") + "</p></div>" +
      (r.ready ? '<button type="button" class="btn" data-poolgo="1"' + (view.busy ? " disabled" : "") + ">" + (view.busy ? "Handing out…" : "Hand out " + r.ready + " now") + "</button>" : "") + "</div>" +
      (groups ? '<ul class="pool-list">' + groups + "</ul>" : "") + away +
      '<details class="pool-d"' + (r.total ? " open" : "") + "><summary>" + (r.ready ? "Who would get them" : "Open work per screener") + '</summary><div class="pool-t"><table><thead><tr><th scope="col">Person</th><th scope="col" class="n">Gets</th><th scope="col" class="n">Open work</th><th scope="col" class="n">Overdue</th></tr></thead><tbody>' + people + "</tbody></table></div>" +
      '<p class="sub">Open work counts screening, full-text waits, QC, medical review and cases. A molecule’s owner gets its articles even above the limit. The pool is also handed out by itself when someone records a decision or comes back from leave.</p></details></section>';
  }
  document.addEventListener("click", e => {
    const t = e.target.closest && e.target.closest("[data-poolgo]"); if (!t || view.busy) return;
    view.busy = true; paint();
    api("allocate-bulk", {}).then(r => { view.busy = false; message(plural(r.allocated, "article") + " handed out" + (r.unallocated ? ", " + r.unallocated + " still in the pool" : "") + "."); return refresh(); })
      .catch(x => { view.busy = false; message(x.message, true); load(); });
  });
  const base = window.render;
  window.render = function () {
    const out = base.apply(this, arguments), host = byId("alcbox");
    if (tab === "Allocation" && host && on()) { if (!byId("poolbox")) { const el = document.createElement("div"); el.id = "poolbox"; host.parentNode.insertBefore(el, host); } paint(); load(); }
    return out;
  };
}
export const ALLOCATION_SCRIPT = "(" + allocationClient.toString() + ")();";
export const ALLOCATION_CSS = [
  "#poolbox{margin:0 0 16px}.pool{padding:16px 18px}.pool-h{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-start;justify-content:space-between}.pool-h h3{margin:0 0 2px}.pool-h p{margin:0}.pool-late{color:var(--red)}",
  ".pool-list{list-style:none;margin:14px 0 0;padding:0;display:grid;gap:8px;grid-template-columns:repeat(auto-fill,minmax(250px,1fr))}.pool-g{display:grid;gap:2px;padding:10px 12px;border:1px solid var(--border);border-radius:10px;overflow-wrap:anywhere}.pool-g.stuck{border-color:var(--amber,#b45309)}",
  ".pool-note{margin:12px 0 0;font-size:13px}.pool-d{margin:12px 0 0}.pool-d summary{cursor:pointer;font-weight:600;padding:6px 0}.pool-t{overflow-x:auto}.pool-t table{width:100%;border-collapse:collapse}.pool-t :is(th,td){text-align:left;padding:8px 10px 8px 0;border-bottom:1px solid var(--border);font-size:13px}.pool-t .n{text-align:right;font-variant-numeric:tabular-nums}.pool-t tbody :is(th,td),.pool-t tbody tr:last-child :is(th,td){text-transform:none;letter-spacing:0;color:var(--fg);border-bottom:1px solid var(--border);vertical-align:top}.pool-t tbody th{font-weight:500}.pool-t .badge{text-transform:none;letter-spacing:0}.pool-t .gets th{font-weight:700}",
  "html[data-mw] .pool{padding:14px}html[data-mw] .pool-t table{min-width:0;table-layout:fixed}html[data-mw] .pool-t :is(th,td){white-space:normal;padding-right:6px;overflow-wrap:anywhere}html[data-mw] .pool-t th.n:nth-child(2),html[data-mw] .pool-t td:nth-child(2){width:15%}html[data-mw] .pool-t thead th:nth-child(3){width:32%}html[data-mw] .pool-t thead th:nth-child(4){width:21%}html[data-mw] .pool-t thead th{letter-spacing:0;font-size:11px}html[data-mw] .pool-h .btn{width:100%;min-height:44px}html[data-mw] .pool-d summary{min-height:44px;display:flex;align-items:center}",
].join("");
