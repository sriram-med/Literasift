// Assignments and screening, phase 4 (flag allocation_engine): who gets the next article to screen.
//
// One table of everybody's open work is built per batch and kept up to date while the batch is handed out, instead of counting every article again
// for every person and every item. The rules, in order: a molecule owner who is present; otherwise a screener with a role for the client who is
// present and under their limit, first whoever screened this molecule most recently, then the lowest share of their limit, then the fewest overdue.
// An article nobody can take stays in the unassigned pool, with the reason.
import { flagOn } from "./flags.js";

export const usesEngine = state => flagOn(state, "allocation_engine");
export const isAway = (p, today) => Boolean(p?.awayFrom && p.awayFrom <= today && (!p.awayUntil || p.awayUntil >= today));
export const POOL_REASONS = { no_screener:"No active screener has a role for this client", away:"Everyone who screens for this client is on leave", full:"Everyone who is present has reached their open limit" };

// Open work per person from the list the planner and the dashboards count: screening, waiting for full text, QC, medical review and cases, one each.
export function loadTable(items) {
  const table = new Map();
  for (const i of items) { if (!i.owner) continue; const x = table.get(i.owner) || { open:0, late:0 }; x.open++; if (i.overdue) x.late++; table.set(i.owner, x); }
  return table;
}
const moleculeKeys = a => { const ms = a.molecules || []; return (ms.length ? ms : [""]).map(m => a.portfolio + "|" + m); };
// Per client and molecule: when each person last recorded a decision.
function lastScreened(assignments) {
  const out = new Map();
  for (const a of assignments || []) {
    const by = a.disposition?.by, at = String(a.disposition?.at || ""); if (!by || !at) continue;
    for (const k of moleculeKeys(a)) { let m = out.get(k); if (!m) out.set(k, m = new Map()); if (at > (m.get(by) || "")) m.set(by, at); }
  }
  return out;
}

// deps: today, defaultCapacity, items() (open work with owner and overdue), screens(profile, portfolio), anyScreener().
export function createAllocator(state, deps) {
  const { today } = deps, table = loadTable(deps.items()), recent = lastScreened(state.assignments), pools = new Map();
  const profiles = state.profiles || [], byEmail = new Map(profiles.map(p => [p.email, p])), nameOf = e => byEmail.get(e)?.name || e;
  const work = e => table.get(e) || { open:0, late:0 }, limit = p => Number(p.capacity) > 0 ? Number(p.capacity) : deps.defaultCapacity;
  const managersScreen = !deps.anyScreener();
  // With no screeners yet, managers screen their own queue without a limit, so nothing sits unassigned.
  const poolFor = portfolio => { let l = pools.get(portfolio); if (!l) pools.set(portfolio, l = managersScreen ? profiles.filter(p => p.role === "manager" && p.active) : profiles.filter(p => deps.screens(p, portfolio))); return l; };
  const take = e => { const x = work(e); table.set(e, { ...x, open:x.open + 1 }); return e; };
  function choose(item) {
    const owners = (state.watches || []).filter(w => w.owner && w.portfolio === item.portfolio && (!w.molecule || (item.molecules || []).includes(w.molecule))).map(w => byEmail.get(w.owner)).filter(p => p?.active);
    const present = owners.find(p => !isAway(p, today)); if (present) return { email:take(present.email), rule:"owner", note:"" };
    const skipped = owners[0] ? "Molecule owner " + nameOf(owners[0].email) + " is on leave" + (owners[0].awayUntil ? " until " + owners[0].awayUntil : "") : "";
    const all = poolFor(item.portfolio).filter(p => p.email !== item.qcPlanned), here = all.filter(p => !isAway(p, today)), room = managersScreen ? here : here.filter(p => work(p.email).open < limit(p));
    if (!room.length) return { email:"", rule:!all.length ? "no_screener" : !here.length ? "away" : "full", note:skipped };
    const keys = moleculeKeys(item), last = p => keys.reduce((n, k) => { const at = recent.get(k)?.get(p.email) || ""; return at > n ? at : n; }, ""), share = p => managersScreen ? work(p.email).open : work(p.email).open / limit(p);
    const best = room.map(p => ({ p, last:last(p), share:share(p), late:work(p.email).late }))
      .sort((a, b) => (a.last === b.last ? 0 : a.last > b.last ? -1 : 1) || a.share - b.share || a.late - b.late || a.p.email.localeCompare(b.p.email))[0];
    return { email:take(best.p.email), rule:best.last ? "same_molecule" : "load", note:skipped ? skipped + "; given to " + nameOf(best.p.email) : "" };
  }
  return { choose, open:e => work(e).open, late:e => work(e).late, limit:e => limit(byEmail.get(e) || {}) };
}
