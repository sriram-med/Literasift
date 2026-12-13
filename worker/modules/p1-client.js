// P1 (pilot) in the browser: the Review board (adjudication queue), the disputes and evidence impact in the review window, the Read / Review
// switch on phones, and the Labels & policy tab. Runs after the main page script and the 3.0 scripts, and checks its flags at the moment of
// use, so switching a flag off in Settings hides its part without a reload.
//
// Like the other 3.0 scripts, the function below is sent to the browser as source text and must not use anything from this module's scope.
export function p1Client() {
  "use strict";
  const D = () => (typeof data !== "undefined" && data) || null;
  const flag = id => typeof flagOnC === "function" && flagOnC(id);
  const E = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
  const byId = id => document.getElementById(id);
  const me = () => (D() && D().viewer && D().viewer.email) || "";
  const isManager = () => Boolean(D() && D().viewer && D().viewer.role === "manager");
  const who = e => { if (!e) return ""; const p = ((D() && D().profiles) || []).find(x => x.email === e); return (p && p.name) || String(e).split("@")[0]; };
  const time = iso => { try { return iso ? new Date(iso).toLocaleString([], { day:"numeric", month:"short", hour:"2-digit", minute:"2-digit" }) : ""; } catch (_) { return iso; } };
  const say = (text, bad) => { if (typeof message === "function") message(text, bad); };
  const post = async (path, body) => {
    const r = await fetch(path, { method:"POST", headers:{ "Content-Type":"application/json", Accept:"application/json" }, body:JSON.stringify(body || {}) });
    const j = await r.json().catch(() => null); if (!r.ok || !j) throw new Error((j && j.error) || "The server answered with an error (HTTP " + r.status + ")."); return j;
  };
  const QC_CODE_FIELD = { "Duplicate missed":"duplicate" };
  const STATUS = { open:["Needs an adjudicator", "amber"], assigned:["With an adjudicator", "blue"], decided:["Decided", "green"], withdrawn:["Withdrawn", "gray"] };
  const pill = (t, tone) => '<span class="p1-pill p1-' + tone + '">' + E(t) + "</span>";

  // ---------------------------------------------------------------- shared: one dispute card
  const board = { rows:[], fields:{}, labels:{}, filter:"todo", busy:false, err:"" };
  const lab = v => board.labels[v] || v;
  const nm = (a, e) => (a && a.names && a.names[e]) || who(e);
  function positionHtml(p, a) {
    const ev = p.evidence || {}, found = ev.found === true ? pill("Found in the article", "green") : ev.found === false ? pill("Not found in the title or abstract", "amber") : "";
    return '<div class="p1-pos"><div class="p1-posh"><span class="sub">' + E(p.role || "Position " + p.side) + "</span> <b>" + E(nm(a, p.by)) + "</b></div>" +
      '<div class="p1-val">' + E(lab(p.value)) + (a.decision && a.decision.value === p.value ? " " + pill("Upheld", "green") : "") + "</div>" +
      (p.rationale ? '<div class="p1-why">' + E(p.rationale) + "</div>" : '<div class="sub">No rationale given</div>') +
      (ev.quote ? '<blockquote class="p1-quote">“' + E(ev.quote) + "”" + (ev.locator ? '<div class="sub">' + E(ev.locator) + "</div>" : "") + "</blockquote>" + found : '<div class="sub">No quotation</div>') + "</div>";
  }
  function cardHtml(a) {
    const f = board.fields[a.field] || { label:a.field, values:[] }, st = STATUS[a.status] || [a.status, "gray"], t = a.target || {};
    const openBtn = t.kind === "screening" && D() && (D().assignments || []).some(x => x.id === t.id) ? ' <button type="button" class="linkbtn" data-p1open="' + E(t.id) + '">Open the article</button>' : "";
    let html = '<article class="p1-card" id="p1c-' + E(a.id) + '"><header class="p1-head"><div><b>' + E(f.label) + "</b> " + pill(st[0], st[1]) + ' <span class="sub">' + E(a.id) + "</span></div>" +
      '<div class="sub">PMID ' + E(t.pmid) + (t.number ? " · case " + E(t.number) : "") + " · " + E(t.portfolio) + " · raised by " + E(nm(a, a.raisedBy)) + " " + E(time(a.raisedAt)) + (a.due && a.status !== "decided" ? " · due " + E(a.due) : "") + openBtn + "</div>" +
      (a.title ? '<div class="p1-title">' + E(a.title) + "</div>" : "") + "</header>" +
      '<div class="p1-positions">' + (a.positions || []).map(p => positionHtml(p, a)).join("") + "</div>";
    if (a.decision) html += '<div class="p1-decision"><b>Decision: ' + E(lab(a.decision.value)) + "</b> " + pill(a.decision.side === "other" ? "A third value" : "Sides with " + a.decision.side, "blue") +
      '<div class="p1-why">' + E(a.decision.rationale) + '</div><div class="sub">' + E(nm(a, a.decision.by)) + ", " + E(time(a.decision.at)) +
      (a.decision.appliedAs === "follow-up" ? " · the record was signed, so this is linked follow-up " + E(a.decision.followUpId) + "; the signed version is unchanged" : " · recorded on the article") + "</div></div>";
    else if (a.adjudicator) html += '<div class="sub p1-who">Adjudicator: <b>' + E(nm(a, a.adjudicator)) + "</b></div>";
    const acts = [];
    if (a.mayClaim && !a.adjudicator) acts.push('<button type="button" class="btn outline sm" data-p1claim="' + E(a.id) + '">Take this dispute</button>');
    if (a.candidates && a.candidates.length) acts.push('<label class="p1-inline"><span class="sr">Adjudicator for ' + E(a.id) + '</span><select data-p1who="' + E(a.id) + '">' +
      '<option value="">Assign to…</option>' + a.candidates.map(c => '<option value="' + E(c.email) + '"' + (c.email === a.adjudicator ? " selected" : "") + ">" + E(c.name) + "</option>").join("") + '</select></label><button type="button" class="btn outline sm" data-p1assign="' + E(a.id) + '">Assign</button>');
    if ((isManager() || a.raisedBy === me()) && (a.status === "open" || a.status === "assigned")) acts.push('<button type="button" class="linkbtn" data-p1withdraw="' + E(a.id) + '">Withdraw</button>');
    if (acts.length) html += '<div class="p1-acts">' + acts.join(" ") + "</div>";
    if (a.mayDecide) html += '<form class="p1-decide" data-own data-p1decide="' + E(a.id) + '"><div class="p1-row"><label>Decision<select name="value" required><option value="">Choose…</option>' +
      f.values.map(v => '<option value="' + E(v) + '">' + E(lab(v)) + "</option>").join("") + '</select></label></div><label>Rationale<textarea name="rationale" rows="3" minlength="10" required placeholder="Why, with reference to the evidence (at least 10 characters)"></textarea></label>' +
      '<div class="sub">You are not one of the original reviewers (' + E((a.excluded || []).map(e => nm(a, e)).join(", ")) + ').</div><button type="submit" class="btn sm">Record the decision</button></form>';
    return html + "</article>";
  }

  // ---------------------------------------------------------------- Review board tab
  const FILTERS = [["todo", "To do"], ["mine", "Assigned to me"], ["open", "Needs an adjudicator"], ["raised", "Raised by me"], ["decided", "Decided"], ["all", "All"]];
  const inFilter = a => board.filter === "all" ? true : board.filter === "decided" ? a.status === "decided" || a.status === "withdrawn" : board.filter === "open" ? a.status === "open" :
    board.filter === "mine" ? a.adjudicator === me() && a.status === "assigned" : board.filter === "raised" ? a.raisedBy === me() : (a.mayDecide || a.mayClaim || (isManager() && a.status === "open"));
  function paintBoard() {
    const box = byId("p1board"); if (!box) return;
    if (!flag("adjudication")) { box.innerHTML = '<div class="empty">Adjudication is a pilot. Switch on its flag in Settings to use it.</div>'; return; }
    const rows = board.rows.filter(inFilter), n = k => board.rows.filter(a => { const f = board.filter; board.filter = k; const r = inFilter(a); board.filter = f; return r; }).length;
    box.innerHTML = '<div class="p1-bar" role="toolbar" aria-label="Filter disputes">' + FILTERS.map(([k, l]) => '<button type="button" class="btn ' + (board.filter === k ? "" : "outline ") + 'sm" aria-pressed="' + (board.filter === k) + '" data-p1filter="' + k + '">' + E(l) + " <span class=\"p1-n\">" + n(k) + "</span></button>").join("") + "</div>" +
      (board.err ? '<div class="empty">' + E(board.err) + "</div>" : board.busy && !board.rows.length ? '<div class="empty">Loading…</div>' : rows.length ? '<div class="p1-list">' + rows.map(cardHtml).join("") + "</div>" :
        '<div class="empty">' + (board.filter === "todo" ? "Nothing waits for you. Disputes are raised from the review window of an article QC sent back." : "No disputes here.") + "</div>");
  }
  async function loadBoard() {
    board.busy = true; board.err = ""; paintBoard();
    try { const r = await post("/api/adjudication", { action:"list" }); board.rows = r.rows; board.fields = r.fields; board.labels = r.labels; }
    catch (e) { board.err = e.message; }
    board.busy = false; paintBoard();
  }
  async function act(body, done) { try { await post("/api/adjudication", body); say(done); await loadBoard(); if (typeof refresh === "function") refresh(); } catch (e) { say(e.message, true); } }
  document.addEventListener("click", e => {
    const t = e.target.closest && e.target.closest("[data-p1filter],[data-p1claim],[data-p1assign],[data-p1withdraw],[data-p1open],[data-p1raise],[data-p1impact],[data-p1rr]"); if (!t) return;
    if (t.dataset.p1filter) { board.filter = t.dataset.p1filter; paintBoard(); return; }
    if (t.dataset.p1claim) { act({ action:"claim", id:t.dataset.p1claim }, "The dispute is yours."); return; }
    if (t.dataset.p1assign) { const s = document.querySelector('[data-p1who="' + t.dataset.p1assign + '"]'); if (!s || !s.value) { say("Choose the adjudicator.", true); return; } act({ action:"assign", id:t.dataset.p1assign, adjudicator:s.value }, "Assigned."); return; }
    if (t.dataset.p1withdraw) { const reason = window.prompt("Why is this dispute withdrawn? (at least 10 characters)"); if (reason) act({ action:"withdraw", id:t.dataset.p1withdraw, reason }, "Withdrawn."); return; }
    if (t.dataset.p1open) { if (typeof openReview === "function") openReview(t.dataset.p1open); return; }
    if (t.dataset.p1raise) { const f = byId("p1raisef"); if (f) { f.hidden = !f.hidden; if (!f.hidden) f.querySelector("select").focus(); } return; }
    if (t.dataset.p1impact) { loadImpact(t.dataset.p1impact); return; }
    if (t.dataset.p1rr) { setRR(t.dataset.p1rr); return; }
  });
  document.addEventListener("submit", async e => {
    const f = e.target; if (!f || !f.dataset) return;
    if (f.dataset.p1decide) { e.preventDefault(); const b = f.querySelector("button[type=submit]"); b.disabled = true; await act({ action:"decide", id:f.dataset.p1decide, value:f.elements.value.value, rationale:f.elements.rationale.value }, "Decision recorded."); b.disabled = false; return; }
    if (f.id === "p1raisef") { e.preventDefault(); raise(f); return; }
    if (f.dataset.p1lab) { e.preventDefault(); labelsSubmit(f); }
  });

  // ---------------------------------------------------------------- review window: disputes, raising one, opening at the disputed field
  const DEC = { excluded:"Rejected", aggregate_safety:"Safety present (aggregate)", potential_icsr:"Potential ICSR", full_text_needed:"Full text needed" };
  function holder(id) { const el = byId("p1rv"); if (el) return el; const box = byId("dispo"); if (!box) return null; const d = document.createElement("section"); d.id = "p1rv"; d.className = "p1-rv"; d.setAttribute("aria-label", "Disputes and evidence impact"); box.insertAdjacentElement("beforebegin", d); return d; }
  async function reviewPanel(id) {
    const a = D() && (D().assignments || []).find(x => x.id === id); if (!a) return;
    const adjOn = flag("adjudication"), impOn = flag("evidence_workspace"), el = holder(id); if (!el) return;
    if (!adjOn && !impOn) { el.hidden = true; return; }
    el.hidden = false; el.dataset.id = id; let html = "";
    const qc = a.qc || {}, field = QC_CODE_FIELD[qc.code] || "validity";
    if (adjOn) {
      let rows = []; try { const r = await post("/api/adjudication", { action:"list", targetId:id }); rows = r.rows; board.fields = r.fields; board.labels = r.labels; } catch (_) { /* not visible to this viewer */ }
      if (byId("p1rv") !== el || el.dataset.id !== id) return;
      const open = rows.find(x => x.status === "open" || x.status === "assigned"), mayRaise = qc.status === "returned" && !open && (a.reviewer === me() || qc.decidedBy === me() || qc.reviewer === me() || isManager());
      if (rows.length) html += '<div class="p1-rvh"><b>Disputes</b></div>' + rows.map(cardHtml).join("");
      if (mayRaise) {
        const vals = (board.fields[field] || {}).values || [], opt = sel => vals.map(v => '<option value="' + E(v) + '"' + (v === sel ? " selected" : "") + ">" + E(board.labels[v] || v) + "</option>").join("");
        const fieldOpts = Object.entries(board.fields).map(([k, f]) => '<option value="' + E(k) + '"' + (k === field ? " selected" : "") + ">" + E(f.label) + "</option>").join("");
        const mine = a.disposition && a.disposition.value;
        html += '<div class="p1-raisebar"><span>' + (qc.code ? "QC sent this back: <b>" + E(qc.code) + "</b>. " : "QC sent this back. ") + 'If the screener and QC disagree, a third reviewer decides.</span> <button type="button" class="btn outline sm" data-p1raise="1" aria-controls="p1raisef">Send to adjudication…</button></div>' +
          '<form id="p1raisef" class="p1-decide" data-own hidden data-id="' + E(id) + '"><label>What is disputed<select name="field">' + fieldOpts + "</select></label>" +
          '<div class="p1-two"><fieldset><legend>Screener (' + E(who(a.reviewer)) + ')</legend><label>Value<select name="va">' + opt(field === "validity" ? mine : "") + '</select></label><label>Quotation from the article<textarea name="qa" rows="2" placeholder="Exact words, copied from the article"></textarea></label><label>Where<input name="la" placeholder="e.g. Case report, paragraph 2; Table 1, row 3"></label></fieldset>' +
          '<fieldset><legend>QC (' + E(who(qc.decidedBy || qc.reviewer)) + ')</legend><label>Value<select name="vb"><option value="">Choose…</option>' + opt("") + '</select></label><label>Quotation from the article<textarea name="qb" rows="2"></textarea></label><label>Where<input name="lb"></label></fieldset></div>' +
          '<button type="submit" class="btn sm">Send to adjudication</button></form>';
      }
      if (qc.status === "returned" && !open) focusDisputed(field);
    }
    if (impOn) html += '<details class="p1-impact" id="p1imp"><summary data-p1impact="' + E(a.pmid) + '">What a correction or retraction of this article would touch</summary><div id="p1impb" class="sub">Open to check.</div></details>';
    el.innerHTML = html;
  }
  function focusDisputed(field) {
    // A QC return opens at the field it disputes: the screening decision (or the duplicate check) is scrolled into view and marked.
    const box = byId("dispo"); if (!box) return; box.classList.add("p1-disputed"); box.setAttribute("data-p1field", field === "duplicate" ? "Duplicate status disputed by QC" : "Screening decision disputed by QC");
    try { box.scrollIntoView({ block:"start", behavior:"smooth" }); } catch (_) { box.scrollIntoView(); }
  }
  async function raise(f) {
    const id = f.dataset.id, field = f.elements.field.value, b = f.querySelector("button[type=submit]"); b.disabled = true;
    try {
      await post("/api/adjudication", { action:"raise", kind:"screening", id, field, positions:[{ value:f.elements.va.value, evidence:{ quote:f.elements.qa.value, locator:f.elements.la.value } }, { value:f.elements.vb.value, evidence:{ quote:f.elements.qb.value, locator:f.elements.lb.value } }] });
      say("Sent to adjudication. The screening decision waits for the adjudicator."); if (typeof refresh === "function") await refresh(); reviewPanel(id);
    } catch (e) { say(e.message, true); b.disabled = false; }
  }
  async function loadImpact(pmid) {
    const b = byId("p1impb"); if (!b || b.dataset.done === pmid) return; b.textContent = "Checking…";
    try {
      const r = await post("/api/evidence-impact", { pmid }), s = r.summary;
      const ret = r.article.retraction ? '<div class="p1-warn">PubMed marks this article: <b>' + E(r.article.retraction) + "</b>" + (r.article.retractionAck ? " · acknowledged by " + E(who(r.article.retractionAck.by)) : "") + "</div>" : "";
      const li = (arr, f) => arr.length ? "<ul>" + arr.map(f).join("") + "</ul>" : '<div class="sub">None.</div>';
      b.innerHTML = ret + '<div class="p1-impn"><span><b>' + s.decisions + "</b> decisions</span><span><b>" + s.decidedOnOlderEvidence + "</b> taken on older evidence</span><span><b>" + s.signed + "</b> signed</span><span><b>" + s.cases + "</b> cases</span><span><b>" + s.packs + "</b> issued packs</span></div>" +
        "<h4>Decisions</h4>" + li(r.decisions, d => "<li>" + E(d.portfolio) + ": " + E(DEC[d.disposition] || d.disposition || "no decision") + (d.reviewer ? " by " + E(who(d.reviewer)) : "") + (d.staleDecision ? " " + pill("taken on older evidence", "amber") : "") + (d.staleQc ? " " + pill("QC on older evidence", "amber") : "") + (d.signed ? " " + pill("signed", "blue") : "") + "</li>") +
        "<h4>Cases</h4>" + li(r.cases, c => "<li>" + E(c.number || c.id) + " · " + E(c.status) + (c.signed ? " " + pill("signed", "blue") : "") + "</li>") +
        "<h4>Issued client packs</h4>" + li(r.packs, p => "<li>" + E(p.client) + " " + E(p.from) + " to " + E(p.to) + " r" + E(p.revision) + (p.frozen ? " " + pill("frozen snapshot", "green") : "") + ' <span class="sub">' + E(time(p.at)) + "</span></li>") +
        (r.followUps.length ? "<h4>Follow-ups on signed records</h4>" + li(r.followUps, x => "<li>" + E(x.id) + ": " + E(lab(x.value)) + " (" + E(x.field) + ")</li>") : "") +
        '<div class="sub">A signed record or an issued pack is never changed: a correction becomes a follow-up or a new pack revision.</div>';
      b.dataset.done = pmid;
    } catch (e) { b.textContent = e.message; }
  }

  // ---------------------------------------------------------------- phones: a Read / Review switch in the review window
  function setRR(mode) {
    const d = byId("dialog"); if (!d) return; d.classList.toggle("p1-read", mode === "read"); d.classList.toggle("p1-review", mode === "review");
    document.querySelectorAll("[data-p1rr]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.p1rr === mode)));
    try { sessionStorage.setItem("p1.rr", mode); } catch (_) { /* ignore */ }
  }
  function ensureRR() {
    const d = byId("dialog"), nav = byId("rvnav"); if (!d || !nav) return;
    const grid = byId("detail") && byId("detail").parentElement && byId("detail").parentElement.parentElement; if (grid && !grid.id) grid.id = "rvgrid";
    let sw = byId("p1rr");
    if (!flag("evidence_workspace")) { if (sw) sw.hidden = true; d.classList.remove("p1-read", "p1-review"); return; }
    if (!sw) { sw = document.createElement("div"); sw.id = "p1rr"; sw.className = "p1-rr"; sw.setAttribute("role", "group"); sw.setAttribute("aria-label", "Show the article or the decision");
      sw.innerHTML = '<button type="button" class="btn outline sm" data-p1rr="read" aria-pressed="false">Read</button><button type="button" class="btn outline sm" data-p1rr="review" aria-pressed="false">Review</button>'; nav.insertAdjacentElement("afterend", sw); }
    sw.hidden = false; let m = "read"; try { m = sessionStorage.getItem("p1.rr") || "read"; } catch (_) { /* ignore */ } setRR(m);
  }

  // ---------------------------------------------------------------- hooks: the review window and keeping the list where it was after a save
  if (typeof window.openReview === "function") {
    const baseOpen = window.openReview;
    window.openReview = function (id) {
      const r = baseOpen.apply(this, arguments);
      try { const box = byId("dispo"); if (box) { box.classList.remove("p1-disputed"); box.removeAttribute("data-p1field"); } const old = byId("p1rv"); if (old) old.remove(); ensureRR(); reviewPanel(id); } catch (e) { console.warn("P1 review window:", e); }
      return r;
    };
  }
  if (typeof window.refresh === "function") {
    const baseRefresh = window.refresh;
    window.refresh = async function () {
      // After a save the list redraws; with the evidence workspace on, it stays scrolled where the reviewer was.
      const keep = flag("evidence_workspace") ? window.scrollY : null, out = await baseRefresh.apply(this, arguments);
      if (keep !== null && Math.abs(window.scrollY - keep) > 4) window.scrollTo(0, keep);
      const d = byId("dialog"); if (d && d.open && typeof active !== "undefined" && active && byId("p1rv")) reviewPanel(active.id);
      return out;
    };
  }

  // ---------------------------------------------------------------- Labels & policy tab (managers)
  const lp = { rows:[], policies:[], clients:[], types:{}, product:"", res:null, err:"" };
  const TYPE = { listedness:"Listedness", indication:"Indication" };
  function paintLabels() {
    const box = byId("p1labels"); if (!box) return;
    if (!flag("client_policy")) { box.innerHTML = '<div class="empty">Client policy is a pilot. Switch on its flag in Settings to use it.</div>'; return; }
    const cl = id => (lp.clients.find(c => c.id === id) || {}).name || (id ? id : "All clients");
    const copt = (sel, any) => (any ? '<option value="">All clients</option>' : '<option value="">Choose…</option>') + lp.clients.map(c => '<option value="' + E(c.id) + '"' + (c.id === sel ? " selected" : "") + ">" + E(c.name) + "</option>").join("");
    const stp = s => s === "approved" ? pill("Approved", "green") : s === "draft" ? pill("Draft", "amber") : s === "proposed" ? pill("Proposed", "amber") : pill(s, "gray");
    const hist = lp.rows.length ? '<div class="p1-scroll"><table class="p1-tab"><thead><tr><th scope="col">Product</th><th scope="col">Market</th><th scope="col">Client</th><th scope="col">Type</th><th scope="col">Version</th><th scope="col">In force from</th><th scope="col">Status</th><th scope="col">Replaced by</th><th scope="col"></th></tr></thead><tbody>' +
      lp.rows.map(r => "<tr><td>" + E(r.product) + "</td><td>" + E(r.market || "–") + "</td><td>" + E(cl(r.client)) + "</td><td>" + E(TYPE[r.assessmentType] || r.assessmentType) + "</td><td>" + E(r.version) + "</td><td>" + E(r.effectiveDate || "–") + "</td><td>" + stp(r.status) + (r.legacy ? ' <span class="sub">saved before P1</span>' : "") +
        (r.approvedBy ? '<div class="sub">' + E(who(r.approvedBy)) + "</div>" : "") + "</td><td>" + E(r.replacedBy || "") + "</td><td>" + (r.status === "draft" ? '<button type="button" class="btn outline sm" data-p1rsi="approve" data-id="' + E(r.id) + '">Approve</button>' : r.status === "approved" ? '<button type="button" class="linkbtn" data-p1rsi="retire" data-id="' + E(r.id) + '">Retire</button>' : "") + "</td></tr>").join("") + "</tbody></table></div>" : '<div class="empty">No reference documents yet.</div>';
    const pols = lp.policies.length ? '<div class="p1-scroll"><table class="p1-tab"><thead><tr><th scope="col">Client</th><th scope="col">Version</th><th scope="col">From</th><th scope="col">Default market</th><th scope="col">Global reference</th><th scope="col">Rules</th><th scope="col">Status</th><th scope="col"></th></tr></thead><tbody>' +
      lp.policies.slice().reverse().map(p => "<tr><td>" + E(p.clientName) + "</td><td>v" + E(p.version) + "</td><td>" + E(p.effectiveFrom) + "</td><td>" + E(p.defaultMarket || "–") + "</td><td>" + (p.globalReferenceApplies ? "Applies where no local label" : "Not used") + '</td><td class="p1-rules">' + E(p.rules || "") + "</td><td>" + stp(p.status) + (p.approvedBy ? '<div class="sub">' + E(who(p.approvedBy)) + "</div>" : "") + "</td><td>" + (p.status === "proposed" ? '<button type="button" class="btn outline sm" data-p1pol="' + E(p.id) + '">Approve</button>' : "") + "</td></tr>").join("") + "</tbody></table></div>" : '<div class="empty">No client policy yet. Without one, a reference applies only for its own market.</div>';
    const res = lp.res ? '<div class="p1-res p1-res-' + E(lp.res.status) + '" role="status"><b>' + E({ resolved:"Resolved", missing:"Missing", ambiguous:"Ambiguous" }[lp.res.status] || lp.res.status) + "</b>" + (lp.res.reference ? ": " + E(lp.res.reference.product + " " + lp.res.reference.market + " v" + lp.res.reference.version) : "") + (lp.res.policy ? ' <span class="sub">policy v' + E(lp.res.policy.version) + "</span>" : "") + (lp.res.reasons.length ? "<ul>" + lp.res.reasons.map(x => "<li>" + E(x) + "</li>").join("") + "</ul>" : "") + "</div>" : "";
    box.innerHTML = (lp.err ? '<div class="empty">' + E(lp.err) + "</div>" : "") +
      '<section class="p1-sec"><h3>Which reference applies?</h3><form data-own data-p1lab="resolve" class="p1-grid"><label>Client<select name="client">' + copt("", true) + '</select></label><label>Product<input name="product" required placeholder="e.g. aciclovir"></label><label>Market or country<input name="market" placeholder="e.g. Germany, US"></label><label>Assessment<select name="assessmentType"><option value="listedness">Listedness</option><option value="indication">Indication</option></select></label><label>On date<input type="date" name="date"></label><button class="btn sm" type="submit">Check</button></form>' + res +
      '<p class="sub">A US label is never used for another market. A global (core) reference is used only where the client\'s policy says so. Missing or ambiguous references are shown as such, and the reviewer records listedness as unknown.</p></section>' +
      '<section class="p1-sec"><h3>Label history</h3><form data-own data-p1lab="filter" class="p1-grid"><label>Product<input name="product" value="' + E(lp.product) + '" placeholder="All products"></label><button class="btn outline sm" type="submit">Show</button></form>' + hist +
      '<details class="p1-add"><summary>Add a reference document</summary><form data-own data-p1lab="rsi" class="p1-grid"><label>Product<input name="product" required></label><label>Market<input name="market" required placeholder="e.g. EU, US, Global"></label><label>Client<select name="client">' + copt("", true) + '</select></label><label>Assessment<select name="assessmentType"><option value="listedness">Listedness (RSI)</option><option value="indication">Indication approval</option></select></label><label>Version<input name="version" required></label><label>In force from<input type="date" name="effectiveDate"></label><label class="p1-wide">Source<input name="source" placeholder="e.g. SmPC section 4.8, revised 2025-03"></label><label class="p1-wide">Authorised text<textarea name="text" rows="6" required minlength="100"></textarea></label><button class="btn sm" type="submit">Save as draft</button></form><p class="sub">A new document is a draft until a manager approves it. Only approved documents decide listedness.</p></details></section>' +
      '<section class="p1-sec"><h3>Client policies</h3>' + pols + '<details class="p1-add"><summary>Propose a policy version</summary><form data-own data-p1lab="policy" class="p1-grid"><label>Client<select name="client" required>' + copt("", false) + '</select></label><label>In force from<input type="date" name="effectiveFrom" required></label><label>Default market<input name="defaultMarket" placeholder="Used when a case gives no country"></label><label class="check"><input type="checkbox" name="globalReferenceApplies"> Use the global (core) reference where no local label exists</label><label class="p1-wide">Rules<textarea name="rules" rows="4" placeholder="Which reference is used for which assessment, and anything a reviewer must apply"></textarea></label><button class="btn sm" type="submit">Propose</button></form><p class="sub">A proposed version applies only after approval. No medical decision, submission or deadline is changed by a policy.</p></details></section>';
  }
  async function loadLabels() {
    lp.err = "";
    try { const [h, p] = await Promise.all([post("/api/label-history", { product:lp.product }), post("/api/client-policy", { action:"list" })]); lp.rows = h.rows; lp.types = h.types; lp.policies = p.policies; lp.clients = p.clients; }
    catch (e) { lp.err = e.message; }
    paintLabels();
  }
  async function labelsSubmit(f) {
    const kind = f.dataset.p1lab, v = n => (f.elements[n] ? f.elements[n].value : ""), b = f.querySelector("button[type=submit]"); if (b) b.disabled = true;
    try {
      if (kind === "filter") { lp.product = v("product"); await loadLabels(); }
      else if (kind === "resolve") { lp.res = await post("/api/reference-resolve", { client:v("client"), product:v("product"), market:v("market"), assessmentType:v("assessmentType"), date:v("date") }); paintLabels(); }
      else if (kind === "rsi") { await post("/api/rsi-save", { product:v("product"), market:v("market"), client:v("client"), assessmentType:v("assessmentType"), version:v("version"), effectiveDate:v("effectiveDate"), source:v("source"), text:v("text") }); say("Saved as a draft. Approve it before use."); await loadLabels(); }
      else if (kind === "policy") { await post("/api/client-policy", { action:"save", client:v("client"), effectiveFrom:v("effectiveFrom"), defaultMarket:v("defaultMarket"), globalReferenceApplies:f.elements.globalReferenceApplies.checked, rules:v("rules") }); say("Policy version proposed. Approve it to put it in force."); await loadLabels(); }
    } catch (e) { say(e.message, true); }
    if (b && b.isConnected) b.disabled = false;
  }
  document.addEventListener("click", async e => {
    const t = e.target.closest && e.target.closest("[data-p1rsi],[data-p1pol]"); if (!t || !byId("p1labels")) return; t.disabled = true;
    try {
      if (t.dataset.p1rsi) { await post("/api/rsi-approve", { id:t.dataset.id, action:t.dataset.p1rsi }); say(t.dataset.p1rsi === "approve" ? "Approved." : "Retired."); }
      else { await post("/api/client-policy", { action:"approve", id:t.dataset.p1pol }); say("Policy approved."); }
      await loadLabels();
    } catch (err) { say(err.message, true); t.disabled = false; }
  });
  document.addEventListener("toggle", e => { const t = e.target; if (t && t.id === "p1imp" && t.open) { const s = t.querySelector("[data-p1impact]"); if (s) loadImpact(s.dataset.p1impact); } }, true);

  // ---------------------------------------------------------------- mount and palette
  function mount(tab) { if (tab === "Review board") { paintBoard(); loadBoard(); } else if (tab === "Labels & policy") { paintLabels(); loadLabels(); } }
  if (typeof window.cmdBuild === "function") {
    const baseBuild = window.cmdBuild;
    window.cmdBuild = function (q) {
      const out = baseBuild.apply(this, arguments), t = String(q || "").trim().toLowerCase(), has = x => !t || x.toLowerCase().includes(t), acts = [];
      const go = tab => () => { const b = document.querySelector('.navbtn[data-tab="' + tab + '"]'); if (b) b.click(); };
      if (flag("adjudication")) acts.push(["Open the Review board (disputes)", go("Review board")]);
      if (flag("client_policy") && isManager()) acts.push(["Labels & policy", go("Labels & policy")]);
      return acts.filter(a => has(a[0])).map(a => ({ g:"Action", label:a[0], run:a[1] })).concat(out).slice(0, 16);
    };
  }
  window.lsp1 = { mount, reviewPanel, loadImpact };
}

export const P1_SCRIPT = "(" + p1Client.toString() + ")();";

export const P1_CSS = [
  ".p1-pill{display:inline-block;border-radius:999px;padding:1px 8px;font-size:12px;font-weight:600;background:var(--accent);color:var(--text)}.p1-green{background:var(--green-soft,#e3f4ea);color:var(--green,#1d7a46)}.p1-amber{background:var(--amber-soft);color:var(--amber)}.p1-blue{background:var(--blue-soft,#e4eefb);color:var(--blue,#2f6fb5)}.p1-gray{background:var(--accent);color:var(--muted)}",
  ".p1-bar{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 12px}.p1-n{opacity:.75;font-variant-numeric:tabular-nums}.p1-list{display:flex;flex-direction:column;gap:12px}",
  ".p1-card{border:1px solid var(--border);border-radius:12px;padding:12px 14px;background:var(--card)}.p1-head{display:flex;flex-direction:column;gap:3px;margin-bottom:8px}.p1-title{font-weight:600}",
  ".p1-positions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.p1-pos{border:1px solid var(--border);border-radius:10px;padding:8px 10px;display:flex;flex-direction:column;gap:4px;min-width:0;overflow-wrap:anywhere}",
  ".p1-pos>.p1-pill,.p1-decide>button{align-self:flex-start}.p1-val{font-size:15px;font-weight:600}.p1-why{white-space:pre-wrap}.p1-quote{margin:4px 0;padding:6px 10px;border-left:3px solid var(--primary);background:var(--accent);border-radius:0 8px 8px 0;font-size:13.5px}",
  ".p1-decision{margin-top:10px;border-top:1px solid var(--border);padding-top:8px}.p1-acts{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:10px}.p1-inline select{min-height:32px}",
  ".p1-decide{display:flex;flex-direction:column;gap:8px;margin-top:10px;border-top:1px dashed var(--border);padding-top:10px}.p1-decide label{display:flex;flex-direction:column;gap:3px;font-size:13.5px}.p1-decide fieldset{border:1px solid var(--border);border-radius:10px;padding:8px;display:flex;flex-direction:column;gap:6px;min-width:0}",
  ".p1-two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.p1-rv{margin:0 0 12px;display:flex;flex-direction:column;gap:10px}.p1-rvh{font-size:14px}",
  ".p1-raisebar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;border:1px solid var(--amber);background:var(--amber-soft);border-radius:10px;padding:8px 10px;font-size:13.5px}",
  ".p1-disputed{outline:2px solid var(--amber);outline-offset:3px;border-radius:12px;position:relative}.p1-disputed::before{content:attr(data-p1field);display:block;font-size:12.5px;font-weight:600;color:var(--amber);margin:0 0 6px}",
  ".p1-impact{border:1px solid var(--border);border-radius:10px;padding:6px 10px}.p1-impact summary{cursor:pointer;font-weight:600;font-size:13.5px}.p1-impact h4{margin:10px 0 4px;font-size:13.5px}.p1-impact ul{margin:0;padding-left:18px;font-size:13.5px}",
  ".p1-impn{display:flex;flex-wrap:wrap;gap:6px 14px;margin-top:8px;font-size:13.5px}.p1-warn{border:1px solid var(--red,#b42318);border-radius:8px;padding:6px 10px;margin-top:8px;color:var(--red,#b42318)}",
  ".p1-rr{display:none;gap:6px;margin:6px 0}.p1-rr[hidden]{display:none!important}",
  ".p1-sec{margin:0 0 18px}.p1-sec h3{margin:0 0 8px;font-size:16px}.p1-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:8px;align-items:end;margin:0 0 10px}.p1-grid label{display:flex;flex-direction:column;gap:3px;font-size:13.5px}.p1-grid .p1-wide{grid-column:1/-1}.p1-grid label.check{flex-direction:row;align-items:center;gap:6px}",
  ".p1-scroll{overflow-x:auto}.p1-tab{width:100%;border-collapse:collapse;font-size:13.5px}.p1-tab th,.p1-tab td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--border);vertical-align:top}.p1-tab th{font-weight:600;color:var(--muted)}.p1-rules{max-width:280px;white-space:pre-wrap}",
  ".p1-res{border:1px solid var(--border);border-radius:10px;padding:8px 10px;margin:0 0 8px;font-size:13.5px}.p1-res ul{margin:4px 0 0;padding-left:18px}.p1-res-resolved{border-color:var(--green,#1d7a46)}.p1-res-missing,.p1-res-ambiguous{border-color:var(--amber);background:var(--amber-soft)}",
  ".p1-add{margin-top:10px}.p1-add summary{cursor:pointer;font-weight:600}",
  "@media (max-width:760px){.p1-positions,.p1-two{grid-template-columns:1fr}.p1-rr{display:flex}",
  "#dialog.p1-read #rvgrid>:last-child,#dialog.p1-review #rvgrid>:first-child,#dialog.p1-read #ls3split,#dialog.p1-review #ls3split{display:none!important}#dialog.p1-read #rvgrid,#dialog.p1-review #rvgrid{grid-template-columns:1fr!important}}",
].join("");
