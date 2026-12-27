// The visual engine: one small set of drawings used by All Assignments and by Pip, so a colour means the same thing everywhere.
// window.LSV draws from plain rows of numbers; every figure is also written as text, so nothing depends on colour. Runs in the page: no module scope.
export function visualClient() {
  "use strict";
  const sum = (v, keys) => keys.reduce((n, k) => n + (v[k[0]] || 0), 0), said = (v, keys) => keys.filter(k => v[k[0]]).map(k => k[1] + " " + v[k[0]].toLocaleString("en")).join(", ");
  const parts = (v, keys, scale) => keys.filter(k => v[k[0]]).map(k => '<i class="v-' + k[2] + '" style="flex:' + v[k[0]] + ' 1 0" title="' + esc(k[1] + ": " + v[k[0]]) + '"></i>').join("");
  const legend = (keys, rows) => { const on = keys.filter(k => rows.some(r => r.v[k[0]])); return on.length < 2 ? "" : '<div class="v-legend">' + on.map(k => '<span><i class="v-' + k[2] + '"></i>' + esc(k[1]) + "</span>").join("") + "</div>"; };
  window.LSV = {
    KEYS:[["late", "Overdue", "late"], ["todo", "To screen", "todo"], ["wait", "Waiting for full text", "wait"], ["next", "With QC or medical review", "next"], ["done", "Closed", "done"]],
    // A thin bar of one total, for a card.
    meter(v, keys) { return '<span class="v-meter" role="img" aria-label="' + esc(said(v, keys) || "Nothing") + '">' + parts(v, keys) + "</span>"; },
    // One row per name, longest first; bars share one scale so they can be compared. pick(row) gives the attributes that make a row a button.
    stack({ title, keys, rows, more }, pick) {
      if (!rows.length) return ""; const max = Math.max(...rows.map(r => sum(r.v, keys)), 1);
      return '<figure class="v-fig"><figcaption>' + esc(title) + "</figcaption>" + legend(keys, rows) + '<div class="v-rows">' + rows.map(r => { const n = sum(r.v, keys), at = pick && pick(r), tag = at ? "button" : "div";
        return "<" + tag + (at ? ' type="button" ' + at : "") + ' class="v-row" title="' + esc(r.label + ": " + said(r.v, keys)) + '"><span class="v-l">' + esc(r.label) + '</span><span class="v-track"><span class="v-bar" style="width:' + Math.max(1.5, n / max * 100).toFixed(1) + '%">' + parts(r.v, keys) + '</span></span><b class="v-n">' + n.toLocaleString("en") + '</b><span class="v-sr">' + esc(said(r.v, keys)) + "</span></" + tag + ">"; }).join("") + "</div>" + (more ? '<p class="sub">' + more + " more not drawn.</p>" : "") + "</figure>";
    },
    // One column per day.
    columns({ title, days }, pick) {
      const max = Math.max(...days.map(d => d.n), 1);
      return '<figure class="v-fig"><figcaption>' + esc(title) + '</figcaption><div class="v-cols">' + days.map(d => '<button type="button" class="v-col' + (d.on ? " on" : "") + '" ' + pick(d) + ' aria-pressed="' + Boolean(d.on) + '" aria-label="' + esc(d.name + ": " + d.n) + '"' + (d.n ? "" : " disabled") + '><b>' + (d.n ? d.n.toLocaleString("en") : "") + '</b><i class="v-' + (d.late ? "late" : "todo") + '" style="height:' + (d.n ? Math.max(4, Math.round(d.n / max * 84)) : 1) + 'px"></i><span>' + esc(d.label) + "</span></button>").join("") + "</div></figure>";
    },
  };
}
export const VISUAL_SCRIPT = "(" + visualClient.toString() + ")();";
export const VISUAL_CSS = [
  ":root{--v-late:#c32f27;--v-todo:#3f83dd;--v-wait:#c98a12;--v-next:#7a4fc0;--v-done:#a9bac3}[data-theme=dark]{--v-late:#f27b73;--v-todo:#5b95e8;--v-wait:#d9a03a;--v-next:#a98af0;--v-done:#56707e}",
  ".v-late{background:var(--v-late)}.v-todo{background:var(--v-todo)}.v-wait{background:var(--v-wait)}.v-next{background:var(--v-next)}.v-done{background:var(--v-done)}",
  ".v-fig{margin:0;min-width:0}.v-fig figcaption{font-weight:600;margin-bottom:8px}.v-legend{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:12px;color:var(--muted);margin-bottom:10px}.v-legend span{display:inline-flex;align-items:center;gap:6px}.v-legend i{width:10px;height:10px;border-radius:3px}",
  ".v-rows{display:grid;gap:2px}.v-row{display:grid;grid-template-columns:minmax(84px,30%) minmax(0,1fr) auto;gap:10px;align-items:center;width:100%;padding:5px 6px;border:0;border-radius:6px;background:none;color:inherit;font:inherit;font-size:13px;text-align:left}button.v-row{cursor:pointer}button.v-row:hover{background:var(--accent)}.v-l{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.v-row .v-n{font-variant-numeric:tabular-nums;font-size:13px;line-height:1.2;margin:0}",
  ".v-bar,.v-meter{display:flex;gap:2px;height:12px}.v-bar i,.v-meter i{min-width:3px}.v-bar i:last-child,.v-meter i:last-child{border-radius:0 4px 4px 0}.v-meter{height:6px;width:100%}.v-meter i:first-child{border-radius:3px 0 0 3px}.v-meter i:only-child{border-radius:3px}.v-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}",
  ".v-cols{display:flex;align-items:flex-end;gap:4px;overflow-x:auto;padding-bottom:2px}.v-col{flex:1 0 34px;display:grid;justify-items:center;align-content:end;gap:4px;min-height:132px;padding:4px 0;border:0;border-radius:6px;background:none;color:inherit;font:inherit;font-size:12px;cursor:pointer}.v-col:hover:enabled,.v-col.on{background:var(--accent)}.v-col.on{box-shadow:inset 0 0 0 2px var(--brand)}.v-col:disabled{cursor:default;color:var(--muted)}.v-col i{width:min(26px,70%);border-radius:4px 4px 0 0}.v-col:disabled i{background:var(--border)}.v-col span{white-space:nowrap}",
].join("");
