// LiteraSift 4.0 RC: operational planning (Module I, items 65 to 67, 71 and 72).
//
// Plain arithmetic on the review queue: each person's recent pace, the order of their open work by due date, and who has room. The
// results are suggestions. A suggested reassignment becomes a proposal that a manager approves, and then runs through the existing
// reassignment endpoint with its own checks and audit entry. Nothing here moves work by itself.
export const OPS_PLAN_VERSION = "ops-plan/1";
const DAY = 86400000;
const addDays = (d, n) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);

// Decisions per day per person over the last `days` days: screening decisions and QC decisions they made.
export function paceOf(assignments, { today, days = 14 } = {}) {
  const from = addDays(today, -days), m = new Map(), bump = e => e && m.set(e, (m.get(e) || 0) + 1);
  for (const a of assignments) {
    if (a.disposition?.at && String(a.disposition.at).slice(0, 10) > from) bump(a.disposition.by || a.reviewer);
    if (a.qc?.decidedAt && String(a.qc.decidedAt).slice(0, 10) > from) bump(a.qc.decidedBy);
  }
  const rates = new Map([...m].map(([e, n]) => [e, n / days]));
  const sorted = [...rates.values()].sort((a, b) => a - b), median = sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : 0;
  return { rates, median, days };
}

// Which open items will probably miss their due date at the holder's recent pace (item 67). Already-overdue items are left to the
// exception list; this looks ahead.
export function breachForecast(items, { today, pace, horizonDays = 14 } = {}) {
  const byOwner = new Map();
  for (const it of items) if (it.owner && it.dueAt && it.dueAt >= today) { if (!byOwner.has(it.owner)) byOwner.set(it.owner, []); byOwner.get(it.owner).push(it); }
  const out = [];
  for (const [owner, list] of byOwner) {
    const own = pace.rates.get(owner), rate = own || pace.median || 0, basis = own ? "their pace" : pace.median ? "the team's median pace (no recent decisions of their own)" : "no pace recorded";
    list.sort((a, b) => a.dueAt.localeCompare(b.dueAt) || String(a.id).localeCompare(String(b.id)));
    list.forEach((it, i) => {
      const finish = rate > 0 ? addDays(today, Math.ceil((i + 1) / rate) - 1) : null;
      if ((finish === null || finish > it.dueAt) && it.dueAt <= addDays(today, horizonDays))
        out.push({ ...it, position:i + 1, projected:finish, basis, perDay:Math.round(rate * 10) / 10 });
    });
  }
  out.sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  return { version:OPS_PLAN_VERSION, items:out.slice(0, 300), total:out.length, method:"Open items of each person in due-date order, finished at their decisions per day over the last " + pace.days + " days. Arrivals, leave and priorities are not modelled." };
}

// Who could take screening work (item 66): unallocated items, and items that will probably be late with someone who has room and covers
// the same client. One suggestion per item; each receiver is filled only up to their capacity.
export function allocationSuggestions(items, people, { today, pace, canScreen, late = [], limit = 30 } = {}) {
  const room = new Map(people.filter(p => !p.away).map(p => [p.email, { ...p, free:Math.max(0, p.capacity - p.open) }]));
  const lateIds = new Set(late.map(x => x.id)), out = [];
  const wanted = items.filter(it => ["unallocated", "screening"].includes(it.state) && (!it.owner || lateIds.has(it.id)))
    .sort((a, b) => String(a.dueAt || "9999").localeCompare(String(b.dueAt || "9999")));
  for (const it of wanted) {
    if (out.length >= limit) break;
    const cands = [...room.values()].filter(p => p.free > 0 && p.email !== it.owner && canScreen(p.email, it.portfolio))
      .sort((a, b) => (a.open / a.capacity) - (b.open / b.capacity) || (pace.rates.get(b.email) || 0) - (pace.rates.get(a.email) || 0) || a.email.localeCompare(b.email));
    const to = cands[0]; if (!to) continue;
    to.free--; to.open++;
    // The reason stays the same from run to run, so an open proposal is not raised twice; the counts go in the evidence.
    out.push({ id:it.id, pmid:it.pmid, client:it.client, from:it.owner || "", to:to.email, toName:to.name, dueAt:it.dueAt || "", toOpen:to.open - 1, toCapacity:to.capacity,
      reason:it.owner ? "Likely to miss its due date of " + it.dueAt + " with " + it.owner + "; " + to.name + " covers this client and has room." : "Nobody holds it; " + to.name + " covers this client and has room." });
  }
  return out;
}

// What-if (item 71): days to clear the open screening and QC work at recent pace, with people added or away.
export function simulate(items, people, { pace, add = 0, away = [] } = {}) {
  const open = items.filter(it => ["unallocated", "screening", "qc_pending", "qc_returned"].includes(it.state)).length;
  const present = people.filter(p => !p.away && !away.includes(p.email));
  const perDay = present.reduce((n, p) => n + (pace.rates.get(p.email) || 0), 0) + Math.max(0, add) * pace.median;
  return { open, people:present.length + Math.max(0, add), perDay:Math.round(perDay * 10) / 10, daysToClear:perDay > 0 ? Math.ceil(open / perDay) : null,
    assumptions:"Each added person works at the team's median pace (" + (Math.round(pace.median * 10) / 10) + " decisions a day); nobody new arrives in the queue." };
}

// One ranked list of what to do next (item 72), from the other results.
export function recommendations({ late = [], suggestions = [], emerging = [], qcHigh = 0, readinessBlocked = 0 } = {}) {
  const out = [];
  if (suggestions.length) out.push({ rank:1, kind:"allocation", text:suggestions.length + " screening item" + (suggestions.length === 1 ? "" : "s") + " could move to someone with room", count:suggestions.length });
  if (late.length) out.push({ rank:2, kind:"deadline", text:late.length + " open item" + (late.length === 1 ? " is" : "s are") + " likely to miss the due date at the current pace", count:late.length });
  if (qcHigh) out.push({ rank:3, kind:"qc", text:qcHigh + " item" + (qcHigh === 1 ? "" : "s") + " waiting for QC carry a high QC priority", count:qcHigh });
  if (emerging.length) out.push({ rank:4, kind:"signal", text:emerging.length + " drug-event pattern" + (emerging.length === 1 ? "" : "s") + " for a medical reviewer to look at", count:emerging.length });
  if (readinessBlocked) out.push({ rank:5, kind:"readiness", text:readinessBlocked + " case" + (readinessBlocked === 1 ? " has" : "s have") + " something to settle before approval", count:readinessBlocked });
  return out;
}
