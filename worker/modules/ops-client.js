// LiteraSift 3.0 RC: operations additions, run in the browser after the main page script and the workspace script.
//
// - In the review window: when QC sent the item back, the QC code and note (and earlier rounds) above the decision, and a decision trail
//   that shows what the screener, QC and the medical reviewer each recorded. Read from /api/v3/reviews/:id, which the workspace script
//   already loads (it passes the answer on as the "ls3:review" event).
// - "Needs attention": work that is overdue, stuck, returned and not reworked, waiting long for full text, without an owner, or in a
//   workflow state that does not add up (/api/v3/exceptions), and, for managers, where work piles up (/api/v3/bottlenecks).
// - QC sampling policy (managers): per client, and a higher rate for new screeners (/api/qc-policy).
// - Notice of changes by others: every 30 seconds while the page is visible, /api/v3/sync is asked for the state's version tag; when it
//   changed and the change was not this page's own, a bar offers to refresh. Nothing reloads on its own.
//
// Like the workspace script, this function is sent as source text and must not use anything from this module's scope.
export function opsClient() {
  "use strict";
  const D = () => (typeof data !== "undefined" && data) || null;
  const flag = id => typeof flagOnC === "function" && flagOnC(id);
  const E = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
  const num = v => { const n = Number(v); return Number.isFinite(n) ? String(n) : "0"; }; // numbers from the server, never markup
  const byId = id => document.getElementById(id);
  const who = e => { if (!e) return ""; const p = ((D() && D().profiles) || []).find(x => x.email === e); return (p && p.name) || String(e).split("@")[0]; };
  const time = iso => { try { return iso ? new Date(iso).toLocaleString([], { day:"numeric", month:"short", hour:"2-digit", minute:"2-digit" }) : ""; } catch (_) { return iso; } };
  const isManager = () => Boolean(D() && D().viewer && D().viewer.role === "manager");
  const getJson = async path => { const r = await fetch(path, { headers:{ Accept:"application/json" } }); const j = await r.json().catch(() => null); if (!r.ok || !j) throw new Error((j && j.error) || "The server answered with an error (HTTP " + r.status + ")."); return j; };
  const DECISIONS = { excluded:"Rejected", aggregate_safety:"Safety present (aggregate)", potential_icsr:"Potential ICSR", full_text_needed:"Full text needed" };
  const QC_WORDS = { pending:"Waiting for QC", approved:"QC agreed", returned:"Sent back" };
  const STATES = { unallocated:"Not allocated", screening:"Screening", full_text_needed:"Full text needed", qc_pending:"Awaiting QC", qc_returned:"Returned by QC", medical_review:"Medical review", closed:"Closed" };
  const openItem = id => { const d = byId("ls3ops"); if (d && d.open) d.close(); if (typeof openReview === "function") openReview(id); };

  // ---------------------------------------------------------------- review window: QC rework note and decision trail
  function drawReview(id, r) {
    const f = byId("review"); if (!f || typeof active === "undefined" || !active || active.id !== id) return;
    let note = byId("ls3rework"); if (!note) { note = document.createElement("div"); note.id = "ls3rework"; note.className = "ls3-rework"; note.setAttribute("role", "note"); (byId("ls3draft") || f).insertAdjacentElement("beforebegin", note); }
    let trail = byId("ls3trail"); if (!trail) { trail = document.createElement("details"); trail.id = "ls3trail"; trail.className = "ls3-trail"; f.insertAdjacentElement("afterend", trail); }
    const dz = (r && r.decisions) || {}, qc = dz.qc, de = dz.de, mr = dz.mr, rounds = dz.returns || [];
    if (qc && qc.status === "returned") {
      const earlier = rounds.slice(0, -1);
      note.innerHTML = "<b>QC sent this back" + (qc.rounds ? " (round " + (qc.rounds + 1) + ")" : "") + "</b>" + (qc.by ? " · " + E(who(qc.by)) + ", " + E(time(qc.at)) : "") +
        (qc.code ? '<div><span class="ls3-code">' + E(qc.code) + "</span></div>" : "") + (qc.note ? "<div>" + E(qc.note) + "</div>" : "") +
        (earlier.length ? '<details><summary class="sub">Earlier returns (' + earlier.length + ")</summary><ul>" + earlier.map(x => "<li>" + E(time(x.at)) + " · " + E(who(x.by)) + ": " + E(x.note) + "</li>").join("") + "</ul></details>" : "");
      note.hidden = false;
    } else { note.hidden = true; note.innerHTML = ""; }
    if (!de && !qc && !mr) { trail.hidden = true; trail.innerHTML = ""; return; }
    const cell = (title, body) => '<div class="ls3-dcol"><b>' + title + "</b>" + body + "</div>";
    const line = (k, v) => v ? '<div><span class="sub">' + k + ":</span> " + E(v) + "</div>" : "";
    const agreement = { qc_agreed:"QC agreed with the screener", qc_returned:"QC sent it back", qc_pending:"Waiting for QC", not_sampled:"Not picked for QC", none:"No decision yet" }[dz.agreement] || "";
    trail.innerHTML = "<summary>Decision trail · " + E(agreement) + "</summary><div class=\"ls3-dgrid\">" +
      cell("Screener", de ? line("Decision", DECISIONS[de.value] || de.value) + line("Reason", de.reason) + line("Note", de.note) + line("By", who(de.by) + (de.at ? ", " + time(de.at) : "")) : '<div class="sub">No decision yet</div>') +
      cell("QC", qc ? line("Status", QC_WORDS[qc.status] || qc.status) + line("Why sampled", qc.reason) + line("Code", qc.code) + line("Note", qc.note) + line("Comment", qc.comment && qc.comment.note) + line("By", qc.by ? who(qc.by) + (qc.at ? ", " + time(qc.at) : "") : who(qc.reviewer)) : '<div class="sub">Not sent to QC</div>') +
      cell("Medical review", mr ? line("Comment", mr.note) + line("Code", mr.code) + line("By", who(mr.by) + (mr.at ? ", " + time(mr.at) : "")) : '<div class="sub">No comment</div>') + "</div>";
    trail.hidden = false;
  }
  document.addEventListener("ls3:review", e => { try { if (flag("workspace_v3")) drawReview(e.detail.id, e.detail.data); } catch (err) { console.warn("LiteraSift 3.0 review notes:", err); } });

  // ---------------------------------------------------------------- needs attention: exceptions and bottlenecks
  const ops = { tab:"exceptions", kind:"", cursor:"", rows:[], next:"" };
  function shell() {
    let d = byId("ls3ops"); if (d) return d;
    d = document.createElement("dialog"); d.id = "ls3ops"; d.className = "ls3-dlg ls3-ops"; d.setAttribute("aria-labelledby", "ls3opsh");
    d.innerHTML = '<div class="ls3-bar"><h2 id="ls3opsh">Needs attention</h2><span class="ls3-seg" role="group" aria-label="View"><button type="button" class="btn outline sm" data-ls3tab="exceptions">Exceptions</button><button type="button" class="btn outline sm" data-ls3tab="bottlenecks">Bottlenecks</button><button type="button" class="btn outline sm" data-ls3tab="agents">Agent findings</button></span><button type="button" class="btn outline sm" id="ls3opsclose">Close</button></div>' +
      '<div id="ls3opskinds" class="ls3-counts"></div><div id="ls3opsbody" class="ls3-opsbody" aria-live="polite"></div>';
    document.body.appendChild(d);
    d.addEventListener("click", e => {
      const t = e.target.closest("[data-ls3tab]"); if (t) { ops.tab = t.dataset.ls3tab; loadOps(); return; }
      const k = e.target.closest("[data-ls3kind]"); if (k) { ops.kind = ops.kind === k.dataset.ls3kind ? "" : k.dataset.ls3kind; loadOps(); return; }
      const o = e.target.closest("[data-ls3open]"); if (o) { openItem(o.dataset.ls3open); return; }
      const ag = e.target.closest("[data-ls3agent]"); if (ag) { agentAct(ag); return; }
      const rc = e.target.closest("[data-ls3rc]"); if (rc) { drawRc(rc.dataset.ls3rc); return; }
      if (e.target.closest("[data-ls3more]")) { loadOps(true); return; }
      if (e.target.closest("#ls3opsclose")) d.close();
    });
    return d;
  }
  async function loadOps(more) {
    const d = shell(), body = byId("ls3opsbody"), kinds = byId("ls3opskinds");
    d.querySelectorAll("[data-ls3tab]").forEach(b => { b.setAttribute("aria-pressed", String(b.dataset.ls3tab === ops.tab)); b.hidden = (b.dataset.ls3tab === "bottlenecks" || b.dataset.ls3tab === "agents") && !isManager(); });
    if (!more) { ops.rows = []; ops.next = ""; body.innerHTML = '<p class="sub">Loading…</p>'; }
    try {
      if (ops.tab === "agents" && isManager()) { kinds.innerHTML = ""; body.innerHTML = await drawAgents(); return; }
      if (ops.tab === "bottlenecks" && isManager()) {
        kinds.innerHTML = ""; const r = await getJson("/api/v3/bottlenecks?days=7"); body.innerHTML = drawBottlenecks(r); return;
      }
      const r = await getJson("/api/v3/exceptions?limit=100" + (ops.kind ? "&kind=" + encodeURIComponent(ops.kind) : "") + (more && ops.next ? "&cursor=" + encodeURIComponent(ops.next) : ""));
      ops.rows = ops.rows.concat(r.items); ops.next = r.nextCursor || "";
      kinds.innerHTML = r.kinds.map(k => '<button type="button" class="ls3-chip' + (ops.kind === k.id ? " on" : "") + '" data-ls3kind="' + E(k.id) + '" aria-pressed="' + (ops.kind === k.id) + '">' + E(k.label) + " <b>" + num(r.counts[k.id]) + "</b></button>").join("");
      const label = id => (r.kinds.find(k => k.id === id) || {}).label || id;
      body.innerHTML = (r.scope === "mine" ? '<p class="sub">Items you are the one to act on.</p>' : "") + (ops.rows.length ? '<table class="ls3-otab"><thead><tr><th>Article</th><th>Stage</th><th>With</th><th class="n">Days</th><th>Why</th></tr></thead><tbody>' +
        ops.rows.map(x => '<tr><td><button type="button" class="linkbtn" data-ls3open="' + E(x.id) + '">' + E(x.title || "PMID " + x.articleId) + '</button><div class="sub">PMID ' + E(x.articleId) + " · " + E(x.client) + "</div></td><td>" + E(STATES[x.state] || x.state) + "</td><td>" + E(who(x.owner) || "nobody") + '</td><td class="n">' + num(x.ageDays) + "</td><td>" + x.kinds.map(k => '<span class="ls3-why">' + E(label(k)) + "</span>").join(" ") + (x.qcReturn && x.qcReturn.code ? '<div class="sub">QC: ' + E(x.qcReturn.code) + "</div>" : "") + "</td></tr>").join("") +
        "</tbody></table>" + (ops.next ? '<div class="ls3-row"><button type="button" class="btn outline sm" data-ls3more>Show more</button><span class="sub">' + ops.rows.length + " of " + r.total + "</span></div>" : "") : '<p class="ls3-empty">Nothing needs attention' + (ops.kind ? " for this reason" : "") + ".</p>");
    } catch (err) { body.innerHTML = '<p class="ls3-warn">' + E(err.message) + "</p>"; }
  }
  function drawBottlenecks(r) {
    const max = Math.max(1, ...r.stages.map(s => s.count));
    const stages = '<h3>By stage</h3><table class="ls3-otab"><thead><tr><th>Stage</th><th class="n">Open</th><th></th><th class="n">Median days</th><th>Oldest</th></tr></thead><tbody>' + r.stages.map(s => '<tr' + (r.busiest === s.state ? ' class="ls3-busy"' : "") + "><td>" + E(STATES[s.state] || s.state) + (r.busiest === s.state ? ' <span class="ls3-why">Most held up</span>' : "") + '</td><td class="n">' + num(s.count) + '</td><td><span class="ls3-barv" style="width:' + Math.round(s.count / max * 100) + '%"></span></td><td class="n">' + num(s.medianAgeDays) + "</td><td>" + (s.oldest ? '<button type="button" class="linkbtn" data-ls3open="' + E(s.oldest.id) + '">PMID ' + E(s.oldest.articleId) + "</button> · " + num(s.oldest.ageDays) + " days" : "") + "</td></tr>").join("") + "</tbody></table>";
    const team = '<h3>By person</h3><table class="ls3-otab"><thead><tr><th>Person</th><th class="n">Screening</th><th class="n">QC</th><th class="n">Medical</th><th class="n">Of capacity</th><th class="n">Overdue</th></tr></thead><tbody>' + (r.team.length ? r.team.map(p => '<tr' + (p.load > 100 ? ' class="ls3-over"' : "") + "><td>" + E(p.name) + '</td><td class="n">' + num(p.de) + '</td><td class="n">' + num(p.qc) + '</td><td class="n">' + num(p.mr) + '</td><td class="n">' + num(p.load) + '%</td><td class="n">' + num(p.overdue) + "</td></tr>").join("") : '<tr><td colspan="6" class="sub">Nobody has open work.</td></tr>') + "</tbody></table>";
    const f = r.flow, closed = Object.values(f.closedByDay || {}).reduce((n, x) => n + x, 0);
    const flow = '<h3>Last ' + num(f.days) + ' days</h3><p>' + num(closed) + " closed. Moved into: " + (Object.keys(f.entered).length ? Object.entries(f.entered).filter(([s]) => s !== "closed").map(([s, n]) => E(STATES[s] || s) + " " + num(n)).join(", ") : "nothing recorded yet") + '.</p><p class="sub">Stage moves are counted from the workflow event log, which started with 3.0; until it covers the whole period, these numbers are partial.</p>';
    return stages + team + flow;
  }
  // ---------------------------------------------------------------- 4.0 agents: findings, proposals waiting for approval, manual runs (managers)
  const SEV = { high:"High", medium:"Medium", low:"Low" };
  async function drawAgents() {
    const [ov, f, p] = await Promise.all([getJson("/api/v4/overview"), getJson("/api/v4/findings?limit=100"), getJson("/api/v4/proposals")]);
    const agents = '<p class="sub">' + (ov.scheduled ? "Agents run on their own schedule, never while a pull is running." : "Scheduled runs are off (flag intel_agents). Agents run only when you start one here.") + " They raise findings and suggest fixes; they change no record and call no AI model.</p>" +
      '<div class="ls3-row">' + ov.agents.map(a => '<button type="button" class="btn outline sm" data-ls3agent="run" data-id="' + E(a.id) + '" title="' + E(a.description) + '">Run ' + E(a.label) + (a.openFindings ? " (" + num(a.openFindings) + ")" : "") + "</button>").join("") + "</div>";
    const props = p.proposals.length ? "<h3>Waiting for your approval</h3>" + p.proposals.map(x => '<div class="ls3-prop"><b>' + E(x.label) + "</b><div>" + E(x.reason) + '</div><div class="ls3-row"><button type="button" class="btn sm" data-ls3agent="approve" data-id="' + E(x.id) + '">Approve and run</button><button type="button" class="btn outline sm" data-ls3agent="reject" data-id="' + E(x.id) + '">Reject</button></div></div>').join("") : "";
    const rows = f.findings.length ? '<table class="ls3-otab"><thead><tr><th>Finding</th><th>Severity</th><th>Seen</th><th></th></tr></thead><tbody>' + f.findings.map(x => "<tr><td><b>" + E(x.title) + "</b>" + (x.detail ? '<div class="sub">' + E(x.detail) + "</div>" : "") + "</td><td>" + E(SEV[x.severity] || x.severity) + "</td><td>" + E(time(x.lastSeen)) + (x.occurrences > 1 ? " · " + num(x.occurrences) + "×" : "") + '</td><td><button type="button" class="btn outline sm" data-ls3agent="dismiss" data-id="' + E(x.id) + '">Dismiss</button></td></tr>').join("") + "</tbody></table>" : '<p class="sub">No open findings.</p>';
    const views = '<h3>Look closer</h3><div class="ls3-row">' + [["qc", "QC priorities"], ["patterns", "QC patterns"], ["plan", "Due dates and room"], ["signals", "Drug-event patterns"]]
      .map(([k, l]) => '<button type="button" class="btn outline sm" data-ls3rc="' + k + '">' + l + "</button>").join("") + '</div><div id="ls3rc" aria-live="polite"></div>';
    return agents + props + views + "<h3>Open findings" + (f.total > f.findings.length ? " (first " + num(f.findings.length) + " of " + num(f.total) + ")" : "") + "</h3>" + rows;
  }
  // 4.0 RC views: read-only tables from the /api/v4 routes, inside this tab.
  async function drawRc(kind) {
    const box = byId("ls3rc"); if (!box) return; box.innerHTML = '<p class="sub">Loading…</p>';
    const tbl = (head, rows) => rows.length ? '<table class="ls3-otab"><thead><tr>' + head.map(h => "<th>" + E(h) + "</th>").join("") + "</tr></thead><tbody>" + rows.map(r => "<tr>" + r.map(c => "<td>" + c + "</td>").join("") + "</tr>").join("") + "</tbody></table>" : '<p class="sub">Nothing to show.</p>';
    const why = f => (f || []).map(x => E(x.text) + " (" + num(x.points) + ")").join("<br>");
    try {
      if (kind === "qc") { const r = await getJson("/api/v4/qc/priorities");
        box.innerHTML = '<p class="sub">' + E(r.note) + "</p>" + tbl(["Item", "Priority", "Why"], r.items.slice(0, 60).map(x => [E(x.kind === "case" ? "Case " + (x.number || x.id) : "PMID " + x.pmid + (x.title ? ": " + x.title : "")), E(x.level) + " · " + num(x.score), why(x.factors)])); }
      else if (kind === "patterns") { const r = await getJson("/api/v4/qc/patterns");
        box.innerHTML = '<p class="sub">' + E(r.note) + " Team: " + num(r.team.returned) + " returned of " + num(r.team.checked) + " checked.</p>" +
          tbl(["Root cause", "Returns", "Trend", "Codes"], r.causes.map(c => [E(c.label), num(c.returns), E(c.trend), c.codes.map(x => E(x.code) + " (" + num(x.n) + ")").join(", ")])) +
          tbl(["Person", "Checked", "Returned", "Rate", "Most common cause"], r.people.map(p => [E(p.name), num(p.checked), num(p.returned), p.enough ? num(p.rate) + "%" : "fewer than " + num(r.minSample) + " checked", p.topCause ? E(p.topCause.label) : ""])); }
      else if (kind === "plan") { const r = await getJson("/api/v4/ops/plan");
        box.innerHTML = '<p class="sub">' + E(r.note) + " " + E(r.late.method) + "</p><p>Open screening and QC work clears in " + (r.simulation.now.daysToClear === null ? "no forecast (no recent decisions)" : num(r.simulation.now.daysToClear) + " days") + " at " + num(r.simulation.now.perDay) + " decisions a day.</p>" +
          tbl(["PMID", "Holder", "Due", "Done at this pace"], r.late.items.slice(0, 40).map(x => [E(x.pmid), E(who(x.owner)), E(x.dueAt), E(x.projected || "no pace")])) +
          "<h3>Could move</h3>" + tbl(["PMID", "From", "To", "Why"], r.suggestions.slice(0, 40).map(x => [E(x.pmid), E(x.from ? who(x.from) : "nobody"), E(x.toName), E(x.reason)])); }
      else if (kind === "signals") { const r = await getJson("/api/v4/signals");
        box.innerHTML = '<p class="sub">' + E(r.note) + (r.register ? " " + E(r.register) : "") + "</p>" +
          tbl(["Product", "Event", "Patients", "Serious unlisted", "Why"], r.emerging.patterns.slice(0, 40).map(x => [E(x.product), E(x.event), num(x.patients), num(x.seriousUnlisted), x.reasons.map(y => E(y.text)).join("<br>")])) +
          "<h3>All pairs, duplicates counted once</h3>" + tbl(["Product", "Event", "Patients", "Reports", "Serious unlisted"], r.pairs.rows.slice(0, 60).map(x => [E(x.product), E(x.event), num(x.patients), num(x.reports), num(x.seriousUnlisted)])); }
    } catch (err) { box.innerHTML = '<p class="ls3-warn">' + E(err.message) + "</p>"; }
  }
  async function agentAct(b) {
    const id = b.dataset.id, kind = b.dataset.ls3agent, post = (path, body) => fetch(path, { method:"POST", headers:{ "Content-Type":"application/json", Accept:"application/json" }, body:JSON.stringify(body) }).then(async r => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "HTTP " + r.status); return j; });
    if (kind === "approve" && !window.confirm("Run this action now? It runs as you, through the same route as doing it by hand.")) return;
    b.disabled = true;
    try {
      if (kind === "run") await post("/api/v4/run", { agent:id });
      else if (kind === "approve" || kind === "reject") await post("/api/v4/proposals/" + encodeURIComponent(id), { decision:kind });
      else if (kind === "dismiss") await post("/api/v4/findings/" + encodeURIComponent(id), { status:"dismissed" });
      loadOps();
    } catch (err) { b.disabled = false; window.alert(err.message); }
  }
  function openOps(tab) { const d = shell(); ops.tab = tab || "exceptions"; ops.kind = ""; if (!d.open) d.showModal(); loadOps(); }

  // ---------------------------------------------------------------- QC sampling policy (managers)
  async function openQcPolicy() {
    let d = byId("ls3qcp");
    if (!d) { d = document.createElement("dialog"); d.id = "ls3qcp"; d.className = "ls3-dlg"; d.setAttribute("aria-labelledby", "ls3qcph"); document.body.appendChild(d); }
    d.innerHTML = '<h2 id="ls3qcph">QC sampling policy</h2><p class="sub">Loading…</p>'; if (!d.open) d.showModal();
    let r; try { r = await api("qc-policy", {}); } catch (err) { d.innerHTML = '<h2 id="ls3qcph">QC sampling policy</h2><p class="ls3-warn">' + E(err.message) + '</p><div class="ls3-row"><button type="button" class="btn outline" data-ls3x>Close</button></div>'; d.querySelector("[data-ls3x]").onclick = () => d.close(); return; }
    const tri = (name, v) => '<select name="' + name + '"><option value=""' + (v === undefined ? " selected" : "") + '>As global</option><option value="yes"' + (v === true ? " selected" : "") + '>Yes</option><option value="no"' + (v === false ? " selected" : "") + ">No</option></select>";
    const g = r.global, ns = r.policy.newScreener || {};
    d.innerHTML = '<h2 id="ls3qcph">QC sampling policy</h2>' + (r.on ? "" : '<p class="ls3-warn">The policy is switched off (feature flag qc_policy): the global settings apply to everyone.</p>') +
      '<p class="sub">Global: ' + E(g.rate) + "% sampled, every rejection checked: " + (g.allExcluded ? "yes" : "no") + ", every potential ICSR checked: " + (g.potentialIcsr ? "yes" : "no") + ". Leave a field empty to use the global setting.</p>" +
      '<form id="ls3qcpf"><table class="ls3-otab"><thead><tr><th>Client</th><th>Sampled %</th><th>Every rejection</th><th>Every potential ICSR</th></tr></thead><tbody>' +
      r.clients.map(c => '<tr data-ls3c="' + E(c.id) + '"><td>' + E(c.name) + '</td><td><input type="number" name="rate" min="0" max="100" step="1" style="width:80px" placeholder="' + E(g.rate) + '" value="' + E(c.own && c.own.rate !== undefined ? c.own.rate : "") + '" aria-label="Sampled percent for ' + E(c.name) + '"></td><td>' + tri("allExcluded", c.own ? c.own.allExcluded : undefined) + "</td><td>" + tri("potentialIcsr", c.own ? c.own.potentialIcsr : undefined) + "</td></tr>").join("") +
      '</tbody></table><fieldset class="ls3-fs"><legend>New screeners</legend><label>Sample <input type="number" name="nsRate" min="0" max="100" step="1" style="width:80px" value="' + E(ns.rate !== undefined ? ns.rate : "") + '" placeholder="off">% of the decisions</label> <label>of a screener\'s first <input type="number" name="nsFirst" min="1" max="1000" step="1" style="width:90px" value="' + E(ns.firstDecisions || 50) + '"> decisions</label><p class="sub">The higher of this and the client\'s rate applies. ' +
      (r.newScreeners.length ? "Applies now to: " + r.newScreeners.map(p => E(p.name) + " (" + num(p.decisions) + ")").join(", ") + "." : "Applies now to nobody.") + "</p></fieldset>" +
      '<p class="sub">This decides only which decisions are sent to QC. It applies to decisions recorded from now on.' + (r.updatedAt ? " Last changed by " + E(who(r.updatedBy)) + ", " + E(time(r.updatedAt)) + "." : "") + '</p><p id="ls3qcpmsg" class="ls3-warn" aria-live="polite"></p><div class="ls3-row"><button type="submit" class="btn">Save policy</button><button type="button" class="btn outline" data-ls3x>Cancel</button></div></form>';
    d.querySelector("[data-ls3x]").onclick = () => d.close();
    byId("ls3qcpf").addEventListener("submit", async e => {
      e.preventDefault(); const clients = {};
      d.querySelectorAll("[data-ls3c]").forEach(tr => { const c = {}, rate = tr.querySelector("[name=rate]").value, a = tr.querySelector("[name=allExcluded]").value, p = tr.querySelector("[name=potentialIcsr]").value;
        if (rate !== "") c.rate = Number(rate); if (a) c.allExcluded = a === "yes"; if (p) c.potentialIcsr = p === "yes"; if (Object.keys(c).length) clients[tr.dataset.ls3c] = c; });
      const f = e.target, policy = { clients }; if (f.nsRate.value !== "") policy.newScreener = { rate:Number(f.nsRate.value), firstDecisions:Number(f.nsFirst.value || 50) };
      try { await api("qc-policy", { policy }); d.close(); if (typeof message === "function") message("QC sampling policy saved."); } catch (err) { byId("ls3qcpmsg").textContent = err.message; }
    });
  }

  // ---------------------------------------------------------------- notice of changes by others
  const sync = { base:"", seen:"", timer:0, busy:false };
  async function tag() { const r = await fetch("/api/v3/sync", { headers:{ Accept:"application/json" }, cache:"no-store" }); if (!r.ok) return ""; const j = await r.json().catch(() => null); return (j && j.etag) || ""; }
  async function rebase() { try { sync.base = await tag(); sync.seen = sync.base; hideBar(); } catch (_) { /* next check tries again */ } }
  function hideBar() { const b = byId("ls3sync"); if (b) b.hidden = true; }
  function showBar() {
    let b = byId("ls3sync");
    if (!b) { b = document.createElement("div"); b.id = "ls3sync"; b.className = "ls3-sync"; b.setAttribute("role", "status");
      b.innerHTML = '<span>The data changed since this page loaded (someone\'s work or an automatic pull).</span><button type="button" class="btn sm" data-ls3sync="go">Refresh</button><button type="button" class="btn outline sm" data-ls3sync="later">Later</button>';
      document.body.appendChild(b);
      b.addEventListener("click", async e => { const x = e.target.closest("[data-ls3sync]"); if (!x) return; if (x.dataset.ls3sync === "later") { hideBar(); return; } x.disabled = true; try { await refresh(); } finally { x.disabled = false; } }); }
    b.hidden = false;
  }
  async function check() {
    if (sync.busy || !flag("live_sync") || document.hidden || !D()) return;
    sync.busy = true;
    try { const t = await tag(); if (!t) return; if (!sync.base) { sync.base = t; sync.seen = t; return; } if (t !== sync.base && t !== sync.seen) { sync.seen = t; showBar(); } }
    catch (_) { /* offline or signed out: try again at the next check */ } finally { sync.busy = false; }
  }
  if (typeof window.refresh === "function") {
    const baseRefresh = window.refresh;
    window.refresh = async function () { const out = await baseRefresh.apply(this, arguments); if (flag("live_sync")) await rebase(); return out; };
  }
  // A change this page made itself is not "someone else's". The server reports each change a request made as "before after" version
  // tags; when the before tag is the one this page knows, the after tag becomes the new base. When it is not, someone else changed the
  // data in between, and the next check still shows the notice.
  if (typeof window.fetch === "function") {
    const baseFetch = window.fetch;
    window.fetch = async function () {
      const res = await baseFetch.apply(this, arguments);
      try { const h = res && res.headers && res.headers.get("X-LiteraSift-Write"); if (h) { const [b, a] = h.split(" "); if (a && (!sync.base || sync.base === b)) { sync.base = a; sync.seen = a; } } } catch (_) { /* ignore */ }
      return res;
    };
  }
  sync.timer = setInterval(check, 30000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });

  // ---------------------------------------------------------------- palette
  if (typeof window.cmdBuild === "function") {
    const baseBuild = window.cmdBuild;
    window.cmdBuild = function (q) {
      const out = baseBuild.apply(this, arguments), t = String(q || "").trim().toLowerCase(), has = x => !t || x.toLowerCase().includes(t), acts = [];
      if (flag("exception_inbox")) { acts.push(["Show work that needs attention", () => openOps("exceptions")]); if (isManager()) acts.push(["Show where work piles up", () => openOps("bottlenecks")]); }
      if (isManager() && flag("qc_policy")) acts.push(["QC sampling policy", openQcPolicy]);
      return acts.filter(a => has(a[0])).map(a => ({ g:"Action", label:a[0], run:a[1] })).concat(out).slice(0, 16);
    };
  }
  window.ls3ops = { openOps, openQcPolicy, check, rebase, drawReview };
}

export const OPS_SCRIPT = "(" + opsClient.toString() + ")();";

export const OPS_CSS = [
  ".ls3-prop{border:1px solid var(--border);border-radius:10px;padding:8px 10px;margin:0 0 8px;font-size:13.5px;display:flex;flex-direction:column;gap:6px}",
  ".ls3-rework{border:1px solid var(--amber);background:var(--amber-soft);border-radius:10px;padding:8px 10px;margin:0 0 10px;font-size:13.5px;display:flex;flex-direction:column;gap:4px}.ls3-rework[hidden]{display:none}",
  ".ls3-code{display:inline-block;background:var(--amber-soft);color:var(--amber);border-radius:999px;padding:1px 8px;font-size:12.5px;font-weight:600}",
  ".ls3-trail{border:1px solid var(--border);border-radius:10px;padding:6px 10px;margin:10px 0;font-size:13.5px}.ls3-trail summary{cursor:pointer;font-weight:600}",
  ".ls3-dgrid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-top:8px}.ls3-dcol{display:flex;flex-direction:column;gap:3px;min-width:0;overflow-wrap:anywhere}",
  ".ls3-ops{width:min(1100px,96vw);max-height:90vh;overflow:auto}.ls3-opsbody{margin-top:10px}.ls3-opsbody h3{margin:14px 0 6px;font-size:15px}",
  ".ls3-otab{width:100%;border-collapse:collapse;font-size:13.5px}.ls3-otab th,.ls3-otab td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--border);vertical-align:top}.ls3-otab .n{text-align:right;font-variant-numeric:tabular-nums}",
  ".ls3-why{display:inline-block;background:var(--accent);border-radius:999px;padding:1px 8px;font-size:12px;margin:1px 0}.ls3-busy td{background:var(--amber-soft)}",
  ".ls3-barv{display:inline-block;height:8px;border-radius:4px;background:var(--primary);min-width:2px}.linkbtn{background:none;border:0;padding:0;color:var(--primary);cursor:pointer;font:inherit;text-align:left}",
  ".ls3-fs{border:1px solid var(--border);border-radius:10px;margin:12px 0;padding:8px 12px}",
  ".ls3-sync{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:50;display:flex;gap:8px;align-items:center;background:var(--card);border:1px solid var(--blue,#2f6fb5);border-radius:12px;padding:8px 12px;box-shadow:0 10px 24px -12px #0006;font-size:13.5px;max-width:94vw}.ls3-sync[hidden]{display:none}",
  "@media (max-width:760px){.ls3-dgrid{grid-template-columns:1fr}}",
].join("");
