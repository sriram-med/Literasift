// P2 (pilot) in the browser.
//
// p2Client runs inside the full app, after the other scripts: the Signals tab (signal review register), the Operations tab (blocked steps,
// alert choices, restore rehearsal), a "Promote to signal review" bar in Insights when one drug and one event are selected, a link to the fast
// queue above My Queue, and opening an item from a link (/#item=<id>, used by the fast queue).
//
// p2Queue is the whole script of the light /queue page: it loads only /api/p2/shell, one page of /api/p2/queue and /api/p2/queue-stats, keeps
// its filters in the address, and asks the server for the clinical charts of the same filter (no ids are uploaded).
//
// Both functions are sent to the browser as source text and must not use anything from this module's scope.
export function p2Client() {
  "use strict";
  const D = () => (typeof data !== "undefined" && data) || null;
  const flag = id => typeof flagOnC === "function" && flagOnC(id);
  const E = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
  const byId = id => document.getElementById(id);
  const isManager = () => Boolean(D() && D().viewer && D().viewer.role === "manager");
  const say = (text, bad) => { if (typeof message === "function") message(text, bad); };
  const time = iso => { try { return iso ? new Date(iso).toLocaleString([], { day:"numeric", month:"short", year:"numeric" }) : ""; } catch (_) { return iso; } };
  const post = async (path, body) => {
    const r = await fetch(path, { method:"POST", headers:{ "Content-Type":"application/json", Accept:"application/json" }, body:JSON.stringify(body || {}) });
    const j = await r.json().catch(() => null); if (!r.ok || !j) throw new Error((j && j.error) || "The server answered with an error (HTTP " + r.status + ")."); return j;
  };
  const pill = (t, tone) => '<span class="p2-pill p2-' + tone + '">' + E(t) + "</span>";

  // ---------------------------------------------------------------- an item opened from a link (/#item=<id>)
  const wanted = /^#item=/.test(location.hash) ? decodeURIComponent(location.hash.slice(6)) : "";
  if (wanted) { let tries = 0; const t = setInterval(() => { tries++; const d = D();
    if (d && d.assignments && typeof openReview === "function") { clearInterval(t); if (d.assignments.some(a => a.id === wanted)) openReview(wanted); else say("That item is not in your list.", true); }
    else if (tries > 120) clearInterval(t); }, 250); }

  // ---------------------------------------------------------------- Signals tab
  const sg = { items:[], meta:null, filter:"", open:"", err:"", busy:false };
  const STATE_TONE = { open:"amber", in_review:"blue", decided:"green", closed:"gray" };
  const stateLabel = s => ((sg.meta && sg.meta.states) || []).find(x => x[0] === s)?.[1] || s;
  const decLabel = s => ((sg.meta && sg.meta.decisions) || []).find(x => x[0] === s)?.[1] || s;
  async function loadSignals() { try { const r = await post("/api/signal-review", { action:"list" }); sg.meta = r; sg.items = r.items; sg.err = ""; } catch (e) { sg.err = e.message; } paintSignals(); }
  function refHtml(r) { return '<li><span class="sub">' + (r.kind === "case" ? "Case" : "Article") + "</span> " + (r.kind === "case" ? E(r.number || r.id) : "PMID " + E(r.pmid || r.id)) + (r.title ? " · " + E(r.title) : "") + "</li>"; }
  function signalCard(s) {
    const ctx = s.context || {}, open = sg.open === s.id, closed = s.status === "closed";
    let h = '<article class="p2-card" id="p2s-' + E(s.id) + '"><header class="p2-head"><button type="button" class="p2-toggle" data-p2sopen="' + E(s.id) + '" aria-expanded="' + open + '"><b>' + E(s.drug) + " · " + E(s.event) + "</b></button> " +
      pill(stateLabel(s.status), STATE_TONE[s.status] || "gray") + ' <span class="sub">' + E(s.id) + " · " + E(s.clientName) + " · owner " + E(s.ownerName) + (s.dueAt && !closed ? " · due " + E(s.dueAt) : "") + "</span></header>" +
      '<div class="p2-ctx"><span><b>' + E(ctx.articles || 0) + "</b> articles</span><span><b>" + E(ctx.cases || 0) + "</b> cases</span>" + (ctx.faers ? "<span><b>" + E(ctx.faers.count) + "</b> FAERS reports" + (ctx.faers.drugReports != null ? " of " + E(ctx.faers.drugReports) + " for the drug" : "") + '<span class="sub"> (' + (ctx.faers.fetched ? "openFDA" : "typed") + (ctx.faers.at ? ", " + E(time(ctx.faers.at)) : "") + ")</span></span>" : "") +
      (open && !closed && s.mayEdit ? '<button type="button" class="btn outline sm" data-p2faers="' + E(s.id) + '">' + (ctx.faers && ctx.faers.fetched ? "Fetch the FAERS count again" : "Fetch the FAERS count from openFDA") + "</button>" : "") +
      '<span class="sub">' + E(ctx.note || "") + "</span></div>";
    if (s.decision) h += '<div class="p2-decision"><b>' + E(decLabel(s.decision.value)) + '</b><div class="p2-why">' + E(s.decision.rationale) + '</div><div class="sub">' + E(s.decision.byName) + ", " + E(time(s.decision.at)) + "</div></div>";
    if (!open) return h + "</article>";
    const ev = s.evidence || [], side = k => ev.filter(e => e.side === k);
    h += '<div class="p2-cols"><section><h4>Supports</h4>' + (side("supporting").map(evHtml).join("") || '<div class="sub">Nothing recorded</div>') + "</section>" +
      "<section><h4>Argues against</h4>" + (side("contradicting").map(evHtml).join("") || '<div class="sub">Nothing recorded</div>') + "</section></div>" +
      "<h4>Alternative explanations</h4>" + ((s.alternatives || []).length ? "<ul>" + s.alternatives.map(a => "<li>" + E(a) + "</li>").join("") + "</ul>" : '<div class="sub">None recorded</div>') +
      "<h4>RMP safety concern</h4>" + (s.rmp ? "<div>" + E(s.rmp.concern) + ' <span class="sub">' + E(s.rmp.product) + "</span></div>" : '<div class="sub">Not mapped</div>') +
      "<details><summary>References (" + (s.refs || []).length + ")</summary><ul class=\"p2-refs\">" + (s.refs || []).map(refHtml).join("") + "</ul></details>" +
      "<h4>Follow-ups</h4>" + ((s.followUps || []).length ? "<ul class=\"p2-fu\">" + s.followUps.map(f => "<li>" + pill(f.status === "done" ? "Done" : "Open", f.status === "done" ? "green" : "amber") + " " + E(f.text) + ' <span class="sub">' + E(f.ownerName) + (f.dueAt ? " · due " + E(f.dueAt) : "") + "</span>" +
        (f.outcome ? '<div class="p2-why">' + E(f.outcome) + "</div>" : "") + (f.status !== "done" && s.mayEdit && !closed ? '<form class="p2-inline" data-own data-p2fudone="' + E(s.id) + "|" + E(f.id) + '"><label><span class="sr">Outcome</span><input name="note" minlength="10" required placeholder="Outcome"></label><button class="btn outline sm">Mark done</button></form>' : "") + "</li>").join("") + "</ul>" : '<div class="sub">None</div>');
    if (s.mayEdit && !closed) h += editForms(s);
    h += "<details><summary>History</summary><ul class=\"p2-hist\">" + (s.history || []).map(x => "<li>" + E(time(x.at)) + " · " + E(x.action) + (x.note ? " · " + E(x.note) : "") + "</li>").join("") + "</ul></details>";
    return h + "</article>";
  }
  function evHtml(e) { return '<div class="p2-ev"><div>' + E(e.text) + "</div>" + (e.quote ? '<div class="p2-quote">“' + E(e.quote) + "”</div>" : "") + (e.ref ? '<div class="sub">Reference ' + E(e.ref) + "</div>" : "") + "</div>"; }
  function editForms(s) {
    const m = sg.meta || {}, opt = (list, cur) => list.map(([k, l]) => '<option value="' + E(k) + '"' + (k === cur ? " selected" : "") + ">" + E(l) + "</option>").join("");
    const refs = (s.refs || []).map(r => [r.kind === "case" ? r.id : (r.pmid || r.id), r.kind === "case" ? "Case " + (r.number || r.id) : "PMID " + (r.pmid || r.id)]);
    let h = '<div class="p2-forms">';
    if (!s.decision) h += '<form class="p2-form" data-own data-p2ev="' + E(s.id) + '"><h4>Add evidence</h4><div class="p2-row"><label>Side<select name="side" required><option value="">Choose…</option>' + opt(m.sides || []) + "</select></label>" +
      '<label>Reference<select name="ref"><option value="">None</option>' + opt(refs) + '</select></label></div><label>What it shows<textarea name="text" rows="2" minlength="10" required></textarea></label><label>Quotation (optional)<input name="quote"></label><button class="btn sm">Add evidence</button></form>';
    h += '<form class="p2-form" data-own data-p2upd="' + E(s.id) + '" data-faers0="' + E(s.context && s.context.faers ? s.context.faers.count : "") + '"><h4>Owner, due date and context</h4><div class="p2-row"><label>Owner<select name="owner">' + opt((m.people || []).map(p => [p.email, p.name]), s.owner) + "</select></label>" +
      '<label>Due<input type="date" name="dueAt" value="' + E(s.dueAt || "") + '"></label><label>FAERS reports (context)<input type="number" min="0" name="faers" value="' + E(s.context && s.context.faers ? s.context.faers.count : "") + '"></label>' +
      '<label>RMP safety concern<select name="rmp"><option value="">Not mapped</option>' + opt((m.concerns || []).filter(c => c.client === s.client).map(c => [c.id, c.concern + " (" + c.product + ")"]), s.rmpConcern || "") + "</select></label></div>" +
      '<label>Alternative explanations, one per line<textarea name="alternatives" rows="2">' + E((s.alternatives || []).join("\n")) + '</textarea></label><button class="btn outline sm">Save</button></form>';
    if (!s.decision) h += '<form class="p2-form" data-own data-p2dec="' + E(s.id) + '"><h4>Decision</h4><label>Decision<select name="decision" required><option value="">Choose…</option>' + opt(m.decisions || []) + '</select></label><label>Rationale<textarea name="rationale" rows="3" minlength="10" required></textarea></label><button class="btn sm">Record the decision</button></form>';
    h += '<form class="p2-form" data-own data-p2fu="' + E(s.id) + '"><h4>Add a follow-up</h4><label>What needs doing<input name="text" minlength="10" required></label><div class="p2-row"><label>Owner<select name="owner">' + opt((m.people || []).map(p => [p.email, p.name]), s.owner) + '</select></label><label>Due<input type="date" name="dueAt"></label></div><button class="btn outline sm">Add follow-up</button></form>';
    if (s.decision && !(s.followUps || []).some(f => f.status !== "done")) h += '<div><button type="button" class="btn outline sm" data-p2close="' + E(s.id) + '">Close the review</button></div>';
    return h + "</div>";
  }
  function paintSignals() {
    const box = byId("p2signals"); if (!box) return;
    if (sg.err) { box.innerHTML = '<div class="empty" role="alert">' + E(sg.err) + "</div>"; return; }
    if (!sg.meta) { box.innerHTML = '<div class="skel"></div>'; return; }
    const tabs = [["", "All"]].concat(sg.meta.states || []), rows = sg.items.filter(s => !sg.filter || s.status === sg.filter);
    box.innerHTML = '<p class="p2-note">' + E(sg.meta.note) + " Promote a drug and event from Insights: choose one drug and one event there.</p>" +
      '<div class="p2-filters" role="group" aria-label="Show">' + tabs.map(([k, l]) => '<button type="button" class="p2-chip" data-p2sf="' + E(k) + '" aria-pressed="' + (sg.filter === k) + '">' + E(l) + " " + sg.items.filter(s => !k || s.status === k).length + "</button>").join("") + "</div>" +
      (rows.length ? rows.map(signalCard).join("") : '<div class="empty">No signal reviews here yet.</div>') + (isManager() ? rmpPanel() : "");
  }
  // RMP safety concerns: managers add and approve; only approved ones can be mapped.
  const rmp = { items:null };
  function rmpPanel() {
    const m = sg.meta || {}, types = [["identified", "Important identified risk"], ["potential", "Important potential risk"], ["missing", "Missing information"]];
    if (!rmp.items) { post("/api/rmp-concerns", { action:"list" }).then(r => { rmp.items = r.items; paintSignals(); }).catch(() => { rmp.items = []; }); return ""; }
    return '<section class="p2-card"><h3>RMP safety concerns</h3><div class="tablewrap"><table><thead><tr><th>Client</th><th>Product</th><th>Concern</th><th>Type</th><th>Status</th><th><span class="sr">Actions</span></th></tr></thead><tbody>' +
      (rmp.items.map(r => "<tr><td>" + E(r.clientName) + "</td><td>" + E(r.product) + "</td><td>" + E(r.concern) + "</td><td>" + E((types.find(t => t[0] === r.type) || ["", r.type])[1]) + "</td><td>" + pill(r.status, r.status === "approved" ? "green" : r.status === "draft" ? "amber" : "gray") + "</td><td>" +
        (r.status === "draft" ? '<button type="button" class="linkbtn" data-p2rmpok="' + E(r.id) + '">Approve</button>' : r.status === "approved" ? '<button type="button" class="linkbtn" data-p2rmpret="' + E(r.id) + '">Retire</button>' : "") + "</td></tr>").join("") || '<tr><td colspan="6" class="sub">None yet</td></tr>') +
      '</tbody></table></div><form class="p2-form" data-own data-p2rmp><h4>Add a safety concern from an approved RMP</h4><div class="p2-row"><label>Client<select name="client" required>' + (m.clients || []).map(c => '<option value="' + E(c.id) + '">' + E(c.name) + "</option>").join("") +
      '</select></label><label>Product<input name="product" required></label><label>Type<select name="type" required>' + types.map(([k, l]) => '<option value="' + k + '">' + E(l) + "</option>").join("") + '</select></label></div><label>Safety concern<input name="concern" required></label><label>Source (RMP version)<input name="source"></label><button class="btn outline sm">Add as draft</button></form></section>';
  }

  // ---------------------------------------------------------------- Insights: promote one drug and event
  function promoteBar() {
    if (!flag("signal_register") || typeof tab === "undefined" || tab !== "Insights" || typeof ins === "undefined") return;
    const box = byId("insbox"); if (!box) return;
    let bar = byId("p2promote"); const f = ins.f || {}, ready = f.drug && f.event && ins.source !== "cases_only";
    if (!ready) { if (bar) bar.remove(); return; }
    if (!bar) { bar = document.createElement("div"); bar.id = "p2promote"; bar.className = "p2-promote"; box.parentNode.insertBefore(bar, box); }
    const key = f.drug + "|" + f.event + "|" + (f.client || "");
    if (bar.dataset.key === key) return; bar.dataset.key = key;
    const clients = (sg.meta && sg.meta.clients) || [];
    bar.innerHTML = '<form class="p2-inline" data-own data-p2promote><span><b>' + E(f.drug) + " · " + E(f.event) + '</b> <span class="sub">Counts here are context, not incidence or proof of a signal.</span></span>' +
      (f.client ? '<input type="hidden" name="client" value="' + E(f.client) + '">' : '<label><span class="sr">Client</span><select name="client" required><option value="">Client…</option>' + clients.map(c => '<option value="' + E(c.id) + '">' + E(c.name) + "</option>").join("") + "</select></label>") +
      '<button class="btn sm">Promote to signal review</button></form>';
    if (!sg.meta) post("/api/signal-review", { action:"list" }).then(r => { sg.meta = r; sg.items = r.items; bar.dataset.key = ""; promoteBar(); }).catch(() => {});
  }
  new MutationObserver(() => promoteBar()).observe(document.body, { childList:true, subtree:true });

  // ---------------------------------------------------------------- Operations tab
  const op = { data:null, alerts:null, rehearsal:null, step:"", err:"" };
  const STEP_TONE = { pull:"amber", evidence:"blue", review:"gray", delivery:"red" };
  async function loadOps() {
    try { const [b, a] = await Promise.all([post("/api/ops-blockers", {}), post("/api/ops-alerts", {})]); op.data = b; op.alerts = a; op.err = "";
      if (isManager()) op.rehearsal = await post("/api/restore-rehearsal", {}).catch(e => ({ error:e.message })); }
    catch (e) { op.err = e.message; } paintOps(); }
  function paintOps() {
    const box = byId("p2ops"); if (!box) return;
    if (op.err) { box.innerHTML = '<div class="empty" role="alert">' + E(op.err) + "</div>"; return; }
    if (!op.data) { box.innerHTML = '<div class="skel"></div>'; return; }
    const d = op.data, rows = d.items.filter(r => !op.step || r.step === op.step);
    let h = '<div class="p2-filters" role="group" aria-label="Step">' + [["", "All steps"]].concat(d.steps).map(([k, l]) => '<button type="button" class="p2-chip" data-p2step="' + E(k) + '" aria-pressed="' + (op.step === k) + '">' + E(l) + " " + (k ? d.counts[k] : d.total) + "</button>").join("") + "</div>" +
      (d.unowned ? '<p class="p2-note">' + d.unowned + " blocked step" + (d.unowned === 1 ? " has" : "s have") + " nobody to act on " + (d.unowned === 1 ? "it" : "them") + ": a manager must assign " + (d.unowned === 1 ? "it." : "them.") + "</p>" : "");
    h += rows.length ? '<div class="tablewrap"><table class="p2-table"><thead><tr><th>Step</th><th>What is blocked</th><th>Owner</th><th>Client</th><th>Since</th><th><span class="sr">Open</span></th></tr></thead><tbody>' + rows.map(r => "<tr><td>" + pill((d.steps.find(s => s[0] === r.step) || ["", r.step])[1], STEP_TONE[r.step] || "gray") + "</td><td><b>" + E(r.label) + "</b>" + (r.detail ? '<div class="sub">' + E(r.detail) + "</div>" : "") + "</td><td>" +
      (r.owner ? E(r.ownerName || r.owner) : '<span class="p2-warn">Nobody: a manager must act</span>') + "</td><td>" + E(r.client) + (r.molecule ? '<div class="sub">' + E(r.molecule) + "</div>" : "") + "</td><td>" + (r.ageDays ? r.ageDays + " day" + (r.ageDays === 1 ? "" : "s") : "Today") + "</td><td>" +
      '<button type="button" class="linkbtn" data-p2go="' + E(r.open.tab) + '"' + (r.open.item ? ' data-p2item="' + E(r.open.item) + '"' : "") + ">Open</button></td></tr>").join("") + "</tbody></table></div>" : '<div class="empty">Nothing is blocked' + (op.step ? " at this step" : "") + ".</div>";
    const a = op.alerts || { steps:[], approved:[], mine:[] };
    h += '<section class="p2-card"><h3>Alerts</h3><p class="sub">' + E(a.note || "") + "</p>" +
      (a.approved.length ? '<form class="p2-form" data-own data-p2optin><fieldset><legend>Tell me when these steps are blocked and waiting for me</legend>' + a.steps.filter(([k]) => a.approved.includes(k)).map(([k, l]) => '<label class="p2-check"><input type="checkbox" name="step" value="' + E(k) + '"' + (a.mine.includes(k) ? " checked" : "") + "> " + E(l) + "</label>").join("") + '</fieldset><button class="btn outline sm">Save my alerts</button></form>' : '<div class="sub">No alerts are offered yet. A manager chooses which steps can alert.</div>') +
      (a.manager ? '<form class="p2-form" data-own data-p2approve><fieldset><legend>Steps people may get alerts for (manager)</legend>' + a.steps.map(([k, l]) => '<label class="p2-check"><input type="checkbox" name="step" value="' + E(k) + '"' + (a.approved.includes(k) ? " checked" : "") + "> " + E(l) + "</label>").join("") + '</fieldset><button class="btn outline sm">Save the offered alerts</button></form>' : "") + "</section>";
    if (isManager()) { const rr = op.rehearsal || {}, last = rr.last;
      h += '<section class="p2-card"><h3>Restore rehearsal</h3>' + (rr.error ? '<div class="sub">' + E(rr.error) + "</div>" : last ? '<div>' + pill(last.ok ? "Passed" : "Problems found", last.ok ? "green" : "red") + " " + E(time(last.at)) + ' <span class="sub">backup ' + E(last.backup || "") + "</span></div>" +
        '<ul class="p2-checks">' + (last.checks || []).map(c => "<li>" + pill(c.ok ? "OK" : "Check", c.ok ? "green" : "red") + " <b>" + E(c.label) + "</b> " + E(c.detail || "") + "</li>").join("") + "</ul>" : '<div class="sub">No rehearsal has run yet.</div>') +
        (rr.available ? '<button type="button" class="btn outline sm" data-p2rehearse>Rehearse a restore now</button> <span class="sub">Restores the newest backup into a separate folder, checks it and resumes one pull job in it (up to 40 seconds). The live data is not touched.</span>' : '<div class="sub">Run on the server: node server/store-admin.mjs rehearse-restore</div>') + "</section>"; }
    box.innerHTML = h;
  }

  // ---------------------------------------------------------------- My Queue: the fast queue link
  function queueLink() {
    if (!flag("fast_queue") || typeof tab === "undefined" || (tab !== "My Queue" && tab !== "All Assignments")) return;
    const main = document.querySelector("main") || document.body; if (byId("p2fastq")) return;
    const a = document.createElement("a"); a.id = "p2fastq"; a.className = "p2-fastq"; a.href = "/queue" + (tab === "All Assignments" ? "?scope=all" : "");
    a.textContent = "Open the fast queue"; a.title = "A lighter page that loads one page of the list at a time";
    const head = main.querySelector(".pagehead,.ph,h1"); (head && head.parentNode ? head.parentNode : main).insertBefore(a, head ? head.nextSibling : main.firstChild);
  }

  // ---------------------------------------------------------------- events
  const form = el => Object.fromEntries(new FormData(el).entries());
  document.addEventListener("submit", async ev => {
    const f = ev.target; if (!f || !f.matches || !f.matches("[data-own]")) return;
    const ds = f.dataset; if (!("p2promote" in ds || ds.p2ev || ds.p2upd || ds.p2dec || ds.p2fu || ds.p2fudone || "p2rmp" in ds || "p2optin" in ds || "p2approve" in ds)) return;
    ev.preventDefault(); const v = form(f), btn = f.querySelector("button"); if (btn) btn.disabled = true;
    try {
      if ("p2promote" in ds) { const r = await post("/api/signal-review", { action:"promote", client:v.client, drug:ins.f.drug, event:ins.f.event }); say(r.existing ? "An open review already exists: " + r.id : "Signal review " + r.id + " opened with " + (r.item.refs || []).length + " references."); sg.open = r.id; sg.meta = null; tab = "Signals"; render(); return; }
      if (ds.p2ev) await post("/api/signal-review", { action:"evidence", id:ds.p2ev, side:v.side, text:v.text, quote:v.quote, ref:v.ref });
      if (ds.p2upd) await post("/api/signal-review", { action:"update", id:ds.p2upd, owner:v.owner, dueAt:v.dueAt || undefined, ...(f.dataset.faers0 === String(v.faers) ? {} : { faers:v.faers === "" ? null : { count:Number(v.faers), source:"FAERS (openFDA), entered by the reviewer", at:new Date().toISOString() } }), rmpConcern:v.rmp || null, alternatives:String(v.alternatives || "").split("\n") });
      if (ds.p2dec) await post("/api/signal-review", { action:"decide", id:ds.p2dec, decision:v.decision, rationale:v.rationale });
      if (ds.p2fu) await post("/api/signal-review", { action:"followup", id:ds.p2fu, text:v.text, owner:v.owner, dueAt:v.dueAt });
      if (ds.p2fudone) { const [id, fid] = ds.p2fudone.split("|"); await post("/api/signal-review", { action:"followup-done", id, fid, note:v.note }); }
      if ("p2rmp" in ds) { await post("/api/rmp-concerns", { action:"save", ...v }); rmp.items = null; }
      if ("p2optin" in ds) { await post("/api/ops-alerts", { steps:[...f.querySelectorAll("input[name=step]:checked")].map(x => x.value) }); say("Your alerts are saved."); return loadOps(); }
      if ("p2approve" in ds) { await post("/api/ops-alerts", { approve:[...f.querySelectorAll("input[name=step]:checked")].map(x => x.value) }); say("Saved."); return loadOps(); }
      say("Saved."); await loadSignals();
    } catch (e) { say(e.message, true); } finally { if (btn) btn.disabled = false; }
  }, true);
  document.addEventListener("click", async ev => {
    const t = ev.target.closest && ev.target.closest("[data-p2sopen],[data-p2sf],[data-p2close],[data-p2faers],[data-p2rmpok],[data-p2rmpret],[data-p2step],[data-p2go],[data-p2rehearse]"); if (!t) return;
    const ds = t.dataset;
    try {
      if (ds.p2sopen !== undefined) { sg.open = sg.open === ds.p2sopen ? "" : ds.p2sopen; paintSignals(); }
      else if (ds.p2sf !== undefined) { sg.filter = ds.p2sf; paintSignals(); }
      else if (ds.p2faers) { t.disabled = true; t.textContent = "Asking openFDA…"; const r = await post("/api/signal-review", { action:"faers", id:ds.p2faers }); const fx = r.item && r.item.context && r.item.context.faers; say(fx ? "FAERS: " + fx.count + " reports name the drug and the event (" + fx.drugReports + " name the drug). Context, not incidence." : "Fetched."); await loadSignals(); }
      else if (ds.p2close) { await post("/api/signal-review", { action:"close", id:ds.p2close }); say("Closed."); await loadSignals(); }
      else if (ds.p2rmpok || ds.p2rmpret) { await post("/api/rmp-concerns", { action:ds.p2rmpok ? "approve" : "retire", id:ds.p2rmpok || ds.p2rmpret }); rmp.items = null; await loadSignals(); }
      else if (ds.p2step !== undefined) { op.step = ds.p2step; paintOps(); }
      else if (ds.p2go) { if (ds.p2item && typeof openReview === "function" && D() && D().assignments.some(a => a.id === ds.p2item)) { openReview(ds.p2item); return; } tab = ds.p2go; render(); }
      else if (ds.p2rehearse !== undefined) { t.disabled = true; t.textContent = "Rehearsing…"; op.rehearsal = { last:await post("/api/restore-rehearsal", { run:true }), available:true }; paintOps(); }
    } catch (e) { say(e.message, true); if (ds.p2rehearse !== undefined) { t.disabled = false; t.textContent = "Rehearse a restore now"; } if (ds.p2faers) { t.disabled = false; t.textContent = "Fetch the FAERS count from openFDA"; } }
  });

  function mount(tabName) {
    if (tabName === "Signals") { paintSignals(); loadSignals(); }
    else if (tabName === "Operations") { paintOps(); loadOps(); }
    queueLink();
  }
  window.lsp2 = { mount };
}

export function p2Queue() {
  "use strict";
  const E = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
  const $ = id => document.getElementById(id);
  const KEYS = ["scope", "stage", "disposition", "due", "client", "molecule", "reviewer", "q", "sort", "dir", "limit", "offset"];
  const st = { shell:null, page:null, stats:null, clin:null, seq:0, etag:{} };
  const params = () => new URLSearchParams(location.search);
  // GET with the ETag of the last answer: an unchanged view comes back as 304 and the copy already held is used.
  const memo = {};
  async function get(url) {
    const h = { Accept:"application/json" }; if (st.etag[url]) h["If-None-Match"] = st.etag[url];
    const r = await fetch(url, { headers:h });
    if (r.status === 304 && memo[url]) return memo[url];
    const j = await r.json().catch(() => null); if (!r.ok || !j) throw new Error((j && j.error) || "HTTP " + r.status);
    const tag = r.headers.get("ETag"); if (tag) { st.etag[url] = tag; memo[url] = j; } return j;
  }
  function setParams(changes, push) {
    const p = params(); for (const [k, v] of Object.entries(changes)) { if (v === "" || v == null) p.delete(k); else p.set(k, v); }
    if (!("offset" in changes)) p.delete("offset");
    const url = location.pathname + (p.toString() ? "?" + p.toString() : "");
    if (push) history.pushState(null, "", url); else history.replaceState(null, "", url); load();
  }
  const sel = (name, label, list, cur) => '<label>' + E(label) + '<select name="' + name + '"><option value="">Any</option>' + list.map(([k, l]) => '<option value="' + E(k) + '"' + (k === cur ? " selected" : "") + ">" + E(l) + "</option>").join("") + "</select></label>";
  function paintFilters() {
    const s = st.shell, p = params(); if (!s) return;
    $("qf").innerHTML = '<label>Show<select name="scope"><option value="mine"' + (p.get("scope") !== "all" ? " selected" : "") + '>My work</option><option value="all"' + (p.get("scope") === "all" ? " selected" : "") + ">Everything I may open</option></select></label>" +
      sel("stage", "Stage", s.stages, p.get("stage") || "") + sel("disposition", "Decision", s.dispositions, p.get("disposition") || "") + sel("due", "Due", s.due, p.get("due") || "") +
      sel("client", "Client", s.clients.map(c => [c.id, c.name]), p.get("client") || "") + sel("molecule", "Molecule", s.molecules.map(m => [m, m]), p.get("molecule") || "") +
      (s.people.length ? sel("reviewer", "Screener", s.people.map(x => [x.email, x.name]), p.get("reviewer") || "") : "") +
      '<label>Search<input type="search" name="q" value="' + E(p.get("q") || "") + '" placeholder="Title, PMID, journal"></label>' +
      '<label>Sort<select name="sort">' + [["due", "Due date"], ["pulled", "Date pulled"], ["title", "Title"], ["pmid", "PMID"]].map(([k, l]) => '<option value="' + k + '"' + ((p.get("sort") || "due") === k ? " selected" : "") + ">" + l + "</option>").join("") + "</select></label>" +
      '<button type="button" class="btn outline sm" id="qclear">Clear filters</button>';
  }
  const bar = (rows, total) => rows.map(r => '<div class="qb"><span class="qbl">' + E(r.label) + '</span><span class="qbt"><span class="qbf" style="width:' + (total ? Math.max(2, Math.round(100 * r.n / total)) : 0) + '%"></span></span><span class="qbn">' + r.n + "</span></div>").join("");
  function paintStats() {
    const s = st.stats; if (!s) return;
    $("qs").innerHTML = '<div class="qk"><b>' + s.total + "</b> items · <b>" + s.overdue + "</b> overdue</div>" +
      '<div class="qcharts"><section><h3>Stage</h3>' + bar(s.byStage, s.total) + "</section><section><h3>Decision</h3>" + bar(s.byDisposition, s.total) + "</section><section><h3>Client</h3>" + bar(s.byClient, s.total) + "</section>" +
      (st.clin && st.clin.charts ? "<section><h3>Top events</h3>" + bar(top(st.clin.charts.matrix), st.clin.matched) + "</section>" : "") + "</div>";
  }
  const top = m => (m.events || []).map((e, i) => ({ label:e, n:(m.cells[i] || []).reduce((a, b) => a + b, 0) }));
  function paintRows() {
    const pg = st.page; if (!pg) return; const p = params(), limit = pg.limit, from = pg.total ? pg.offset + 1 : 0, to = Math.min(pg.total, pg.offset + limit);
    $("qr").innerHTML = pg.rows.length ? '<table><thead><tr><th>Article</th><th>Client · molecule</th><th>Stage</th><th>Screener</th><th>Due</th></tr></thead><tbody>' + pg.rows.map(r =>
      '<tr><td><a href="/#item=' + encodeURIComponent(r.id) + '">' + E(r.title) + '</a><div class="sub">PMID ' + E(r.pmid) + (r.journal ? " · " + E(r.journal) : "") + (r.date ? " · " + E(r.date) : "") + "</div></td><td>" + E(r.client) + '<div class="sub">' + E(r.molecules.join(", ")) + "</div></td><td>" + E(r.stageLabel) +
      (r.disposition ? '<div class="sub">' + E(r.disposition.replace(/_/g, " ")) + "</div>" : "") + "</td><td>" + E(r.reviewer) + "</td><td" + (r.overdue ? ' class="od"' : "") + ">" + E(r.dueAt || "") + (r.overdue ? '<div class="sub">Overdue</div>' : "") + "</td></tr>").join("") + "</tbody></table>"
      : '<div class="empty">Nothing matches these filters.</div>';
    $("qp").innerHTML = '<span>' + from + "–" + to + " of " + pg.total + '</span><button type="button" class="btn outline sm" data-off="' + Math.max(0, pg.offset - limit) + '"' + (pg.offset ? "" : " disabled") + '>Previous</button><button type="button" class="btn outline sm" data-off="' + (pg.offset + limit) + '"' + (to < pg.total ? "" : " disabled") + ">Next</button>";
  }
  async function load() {
    const my = ++st.seq, qs = params().toString(), u = qs ? "?" + qs : "";
    $("qmsg").textContent = "";
    try {
      if (!st.shell) { st.shell = await get("/api/p2/shell"); $("who").textContent = st.shell.viewer.name; paintFilters(); }
      const statsQs = new URLSearchParams(qs); statsQs.delete("offset"); statsQs.delete("limit"); statsQs.delete("sort"); statsQs.delete("dir");
      const [page, stats] = await Promise.all([get("/api/p2/queue" + u), get("/api/p2/queue-stats" + (statsQs.toString() ? "?" + statsQs : ""))]);
      if (my !== st.seq) return; st.page = page; st.stats = stats; paintFilters(); paintRows(); paintStats();
      if (st.shell.flags.clinical_insights) {
        const r = await fetch("/api/insights", { method:"POST", headers:{ "Content-Type":"application/json" }, body:JSON.stringify({ source:"articles", queue:statsQs.toString() }) }).then(x => x.ok ? x.json() : null).catch(() => null);
        if (my === st.seq) { st.clin = r; paintStats(); }
      }
    } catch (e) { $("qmsg").textContent = e.message; }
  }
  document.addEventListener("change", e => { const t = e.target; if (t.name && KEYS.includes(t.name) && t.name !== "q") setParams({ [t.name]:t.value }, true); });
  let timer = 0; document.addEventListener("input", e => { if (e.target.name === "q") { clearTimeout(timer); const v = e.target.value; timer = setTimeout(() => setParams({ q:v }, false), 350); } });
  document.addEventListener("click", e => { const t = e.target.closest("[data-off],#qclear,#theme"); if (!t) return;
    if (t.id === "qclear") { history.pushState(null, "", location.pathname); load(); return; }
    if (t.id === "theme") { const d = document.documentElement, dark = d.dataset.theme !== "dark"; d.dataset.theme = dark ? "dark" : "light"; try { localStorage.setItem("theme", dark ? "dark" : "light"); } catch (_) {} return; }
    setParams({ offset:t.dataset.off }, true); window.scrollTo(0, 0); });
  window.addEventListener("popstate", load);
  try { const th = localStorage.getItem("theme"); if (th) document.documentElement.dataset.theme = th; } catch (_) {}
  load();
}

export const P2_SCRIPT = "(" + p2Client.toString() + ")();";

export const P2_CSS = [
  ".p2-pill{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;font-weight:600;background:var(--muted);color:var(--fg)}",
  ".p2-green{background:color-mix(in srgb,var(--green,#15803d) 16%,transparent);color:var(--green,#15803d)}.p2-amber{background:color-mix(in srgb,#b45309 16%,transparent);color:#92400e}",
  ".p2-blue{background:color-mix(in srgb,#1d4ed8 14%,transparent);color:#1d4ed8}.p2-red{background:color-mix(in srgb,#b91c1c 14%,transparent);color:#b91c1c}.p2-gray{background:var(--muted)}",
  "[data-theme=dark] .p2-amber{color:#fbbf24}[data-theme=dark] .p2-blue{color:#93c5fd}[data-theme=dark] .p2-red{color:#fca5a5}",
  ".p2-card{border:1px solid var(--border);border-radius:12px;padding:14px 16px;margin:0 0 12px;background:var(--card)}.p2-card h3{margin:0 0 8px;font-size:15px}.p2-card h4{margin:12px 0 6px;font-size:13px}",
  ".p2-head{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:baseline}.p2-toggle{all:unset;cursor:pointer;font-size:15px}.p2-toggle:focus-visible{outline:2px solid var(--primary);outline-offset:2px;border-radius:4px}",
  ".p2-ctx{display:flex;flex-wrap:wrap;gap:4px 16px;margin:8px 0;font-size:13px}.p2-ctx .sub{flex-basis:100%}",
  ".p2-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px}.p2-ev{padding:8px 10px;border-radius:8px;background:var(--accent);margin:0 0 6px;font-size:13.5px}.p2-quote{font-style:italic;margin-top:4px}",
  ".p2-decision{margin:8px 0;padding:8px 10px;border-radius:8px;border:1px solid var(--border)}.p2-why{white-space:pre-wrap;margin:4px 0}",
  ".p2-forms{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px;margin-top:12px}.p2-form{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border:1px solid var(--border);border-radius:10px}",
  ".p2-form label{display:flex;flex-direction:column;gap:4px;font-size:13px}.p2-form>button,.p2-inline>button{align-self:flex-start}.p2-row{display:flex;flex-wrap:wrap;gap:8px}.p2-row>label{flex:1 1 140px}",
  ".p2-form fieldset{border:0;padding:0;margin:0;display:flex;flex-wrap:wrap;gap:6px 16px}.p2-form legend{font-size:13px;margin-bottom:4px}.p2-check{flex-direction:row!important;align-items:center}",
  ".p2-inline{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.p2-filters{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 12px}",
  ".p2-chip{border:1px solid var(--border);background:var(--card);border-radius:999px;padding:4px 12px;font-size:13px;cursor:pointer;color:inherit}.p2-chip[aria-pressed=true]{background:var(--primary);color:var(--primary-fg,#fff);border-color:var(--primary)}",
  ".p2-note{font-size:13px;color:var(--muted-fg);margin:0 0 12px}.p2-warn{color:#b91c1c;font-weight:600}[data-theme=dark] .p2-warn{color:#fca5a5}",
  ".p2-promote{border:1px solid var(--border);border-radius:12px;padding:10px 14px;margin:0 0 12px;background:var(--card)}",
  ".p2-fastq{display:inline-block;margin:0 0 10px;font-size:13px}.p2-refs,.p2-hist,.p2-fu,.p2-checks{margin:6px 0;padding-left:18px;font-size:13px}.p2-fu li{margin:0 0 8px}",
].join("");

// The light queue page: the design tokens, this page's own styles and its script; no app state.
export function queuePage(tokens) {
  const css = tokens + "*{box-sizing:border-box}body{margin:0;font:14px/1.45 var(--ls-font,system-ui,sans-serif);background:var(--ls-bg);color:var(--ls-fg)}" +
    "header{display:flex;align-items:center;gap:12px;padding:12px 20px;border-bottom:1px solid var(--ls-border-subtle);background:var(--ls-surface)}header h1{font-size:17px;margin:0}header .sp{flex:1}" +
    "a{color:var(--ls-brand)}:focus-visible{outline:2px solid var(--ls-focus);outline-offset:2px}main{padding:16px 20px;max-width:1400px;margin:0 auto}.sub{color:var(--ls-fg-muted);font-size:12.5px}" +
    "#qf{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:flex-end;margin:0 0 14px}#qf label{display:flex;flex-direction:column;gap:3px;font-size:12.5px;color:var(--ls-fg-muted)}" +
    "select,input{font:inherit;padding:6px 8px;border:1px solid var(--ls-border);border-radius:8px;background:var(--ls-bg);color:var(--ls-fg)}" +
    ".btn{font:inherit;padding:6px 12px;border-radius:8px;border:1px solid var(--ls-brand);background:var(--ls-brand);color:var(--ls-fg-on-brand,#fff);cursor:pointer}.btn.outline{background:transparent;color:var(--ls-fg);border-color:var(--ls-border-subtle)}.btn:disabled{opacity:.5;cursor:default}" +
    ".qk{margin:0 0 10px}.qcharts{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin:0 0 16px}.qcharts section{border:1px solid var(--ls-border-subtle);border-radius:12px;padding:10px 12px;background:var(--ls-surface)}" +
    ".qcharts h3{font-size:13px;margin:0 0 8px}.qb{display:grid;grid-template-columns:minmax(0,1fr) 90px 40px;gap:8px;align-items:center;font-size:12.5px;margin:3px 0}.qbl{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
    ".qbt{height:8px;border-radius:4px;background:var(--ls-surface-sunken)}.qbf{display:block;height:8px;border-radius:4px;background:var(--ls-brand)}.qbn{text-align:right;font-variant-numeric:tabular-nums}" +
    "table{width:100%;border-collapse:collapse;background:var(--ls-surface);border:1px solid var(--ls-border-subtle);border-radius:12px;overflow:hidden}th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--ls-border-subtle);vertical-align:top}" +
    "th{font-size:12px;color:var(--ls-fg-muted);font-weight:600}td.od{color:var(--ls-danger)}#qp{display:flex;gap:8px;align-items:center;justify-content:flex-end;margin:12px 0}" +
    ".empty{padding:28px;text-align:center;color:var(--ls-fg-muted)}#qmsg{color:var(--ls-danger)}@media(max-width:700px){main{padding:12px}td:nth-child(4),th:nth-child(4){display:none}}";
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Queue · LiteraSift</title><style>' + css + "</style></head><body>" +
    '<header><h1>Queue</h1><a href="/#My%20Queue">Open the full app</a><span class="sp"></span><span id="who" class="sub"></span><button type="button" class="btn outline" id="theme" aria-label="Toggle dark mode">Theme</button><form method="post" action="/logout" style="margin:0"><button class="btn outline" type="submit">Sign out</button></form></header>' +
    '<main><div id="qf" role="search" aria-label="Filters"></div><div id="qmsg" role="alert"></div><div id="qs" aria-live="polite"></div><div id="qr"></div><div id="qp"></div></main><script>(' + p2Queue.toString() + ")();</script></body></html>";
}
