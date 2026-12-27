// Scores the engine on the invented cases. Pairs: the medicine is the same and one event name contains the other.
const lc = s => String(s).toLowerCase().replace(/ae/g, "e").replace(/oe/g, "e").replace(/s\b/g, ""), like = (a, b) => lc(a).includes(lc(b)) || lc(b).includes(lc(a));
export function score(engine, cases) {
  const r = {}, bump = (k, f) => { (r[k] ||= { tp:0, fp:0, fn:0 })[f]++; }, wrong = [];
  for (const c of cases) {
    const x = engine.read({ id:c.t, title:c.t, abstract:c.a }, c.n), here = x.pairs.filter(p => p.from === "this article" && p.attribution !== "mentioned"), miss = (k, what) => wrong.push(c.t.slice(0, 34) + " | " + k + " | " + what);
    for (const [d, e, at] of c.pairs) { const hit = here.find(p => like(p.drug, d) && like(p.event, e)); if (!hit) { bump("pairs", "fn"); miss("pair missed", d + "/" + e); } else { bump("pairs", "tp"); if (hit.attribution === at) bump("attribution", "tp"); else { bump("attribution", "fp"); bump("attribution", "fn"); miss("attribution", e + ": " + hit.attribution + " not " + at + " [" + hit.cue + "]"); } } }
    // Only wrong when the gold names no such event anywhere, neither as a pair nor in a group.
    for (const p of here) if (!c.pairs.some(([d, e]) => like(p.drug, d) && like(p.event, e)) && !c.groups.some(g => like(p.event, g[1])) && !(c.extra || []).some(e => like(p.event, e))) { bump("pairs", "fp"); miss("pair extra", p.drug + "/" + p.event + " " + p.attribution + " [" + p.cue + "]"); }
    const loe = [...new Set(x.loe.filter(l => l.from === "this article").map(l => l.drug.toLowerCase()))];
    for (const d of c.loe) if (loe.some(l => like(l, d))) bump("loe", "tp"); else { bump("loe", "fn"); miss("loe missed", d); } for (const l of loe) if (!c.loe.some(d => like(l, d))) { bump("loe", "fp"); miss("loe extra", l); }
    const off = x.found.offLabel; if (off || c.off) { bump("offLabel", off && c.off ? "tp" : off ? "fp" : "fn"); if (off !== c.off) miss("off", String(off)); }
    const n = x.patients.people.length; for (let i = 0; i < Math.max(n, c.people); i++) bump("people", i < Math.min(n, c.people) ? "tp" : n > c.people ? "fp" : "fn"); if (n !== c.people) miss("people", n + " not " + c.people);
    for (const [k, e] of c.groups) if (x.patients.groups.some(g => g.n === k && (e === "loe" ? g.lackOfEffect : g.events.some(y => like(y, e))))) bump("groups", "tp"); else { bump("groups", "fn"); miss("group missed", k + " " + e); }
    for (const g of x.patients.groups) if (!c.groups.some(([k, e]) => g.n === k && (e === "loe" ? g.lackOfEffect : g.events.some(y => like(y, e))))) { bump("groups", "fp"); miss("group extra", g.n + " " + g.events.join(",") + (g.lackOfEffect ? " loe" : "")); }
    bump("kind", x.kind.id === c.kind ? "tp" : "fp"); if (x.kind.id !== c.kind) { bump("kind", "fn"); miss("kind", x.kind.id + " not " + c.kind); }
  }
  for (const v of Object.values(r)) { v.precision = v.tp + v.fp ? +(v.tp / (v.tp + v.fp)).toFixed(2) : 1; v.recall = v.tp + v.fn ? +(v.tp / (v.tp + v.fn)).toFixed(2) : 1; }
  return { r, wrong };
}
