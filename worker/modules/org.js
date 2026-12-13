// LiteraSift 4.0 Stable: the organisation layer (foundation).
//
// An organisation groups clients and the people who work on them, so one deployment can later hold more than one company's work.
// This release records organisations and checks every boundary the data already crosses. It does not yet hide one organisation's work
// from another organisation's managers: a manager still sees every client, as before, and the boundary check says so plainly.
// Screeners, QC and medical reviewers already see only the clients they hold a role in (rolesIn / mayAccess), with or without organisations.
//
// Organisations live in org/organisations.json in the bucket, never in the state document, so removing that file removes the layer.
export const ORG_VERSION = "org/1";
export const ORG_KEY = "org/organisations.json";

const low = s => String(s || "").trim().toLowerCase();
const slug = s => low(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function emptyRegistry() { return { version:ORG_VERSION, organisations:[], platform:[] }; }

// One organisation as a manager saved it: a name, its clients (by id) and its people (by email). Unknown clients are refused.
export function validateOrg(input, state) {
  const name = String(input?.name || "").trim().slice(0, 80);
  if (!name) return { error:"Enter the organisation's name." };
  const known = new Set((state.clients || []).map(c => c.id));
  const clients = [...new Set((Array.isArray(input.clients) ? input.clients : []).map(String))];
  const unknown = clients.filter(id => !known.has(id));
  if (unknown.length) return { error:"Unknown client: " + unknown.slice(0, 3).join(", ") + "." };
  const people = [...new Set((Array.isArray(input.people) ? input.people : []).map(low).filter(Boolean))];
  const bad = people.filter(e => !EMAIL.test(e));
  if (bad.length) return { error:"Not an email address: " + bad.slice(0, 3).join(", ") + "." };
  return { org:{ id:String(input.id || slug(name) || "org"), name, clients, people } };
}

// Platform managers are the people allowed to work across organisations (for example the team that runs the deployment).
export function validatePlatform(list) {
  const people = [...new Set((Array.isArray(list) ? list : []).map(low).filter(Boolean))];
  const bad = people.filter(e => !EMAIL.test(e));
  return bad.length ? { error:"Not an email address: " + bad.slice(0, 3).join(", ") + "." } : { platform:people };
}

export function saveOrg(registry, org) {
  const reg = { ...emptyRegistry(), ...(registry || {}) };
  const others = (reg.organisations || []).filter(o => o.id !== org.id);
  return { ...reg, organisations:[...others, org].sort((a, b) => a.name.localeCompare(b.name)) };
}
export function removeOrg(registry, id) {
  const reg = { ...emptyRegistry(), ...(registry || {}) };
  return { ...reg, organisations:(reg.organisations || []).filter(o => o.id !== id) };
}

// Which organisation each client and each person is in, from the registry alone.
export function orgIndex(registry) {
  const byClient = new Map(), byPerson = new Map();
  for (const o of registry?.organisations || []) {
    for (const c of o.clients || []) byClient.set(c, [...(byClient.get(c) || []), o.id]);
    for (const p of o.people || []) byPerson.set(low(p), [...(byPerson.get(low(p)) || []), o.id]);
  }
  return { byClient, byPerson, platform:new Set((registry?.platform || []).map(low)) };
}

// Every place where the work already crosses an organisation boundary. Read-only: nothing is moved or changed.
// severity: "fail" is work or access that would leak between organisations; "warn" is something to settle before isolation is switched on.
export function boundaryReport(state, registry) {
  const orgs = registry?.organisations || [], idx = orgIndex(registry), out = [];
  const add = (kind, severity, text, examples = [], count = examples.length) => out.push({ kind, severity, text, count, examples:examples.slice(0, 5) });
  const clients = state.clients || [], byName = new Map(clients.map(c => [low(c.name), c.id]));
  const clientOfPortfolio = p => byName.get(low(p)) || "";
  const orgOfClient = id => (idx.byClient.get(id) || [])[0] || "";
  const orgsOfPerson = e => idx.byPerson.get(low(e)) || [];
  const outside = (email, clientId) => {
    if (!email || !clientId) return false;
    const org = orgOfClient(clientId);
    return Boolean(org) && !idx.platform.has(low(email)) && !orgsOfPerson(email).includes(org);
  };
  if (!orgs.length) return { organisations:0, checks:[], isolated:false, note:"No organisations recorded. The deployment works as one organisation, as before." };

  for (const [c, list] of idx.byClient) if (list.length > 1) add("client_in_two", "fail", "A client is in more than one organisation", [clients.find(x => x.id === c)?.name || c]);
  const noOrg = clients.filter(c => !idx.byClient.has(c.id)).map(c => c.name);
  if (noOrg.length) add("client_without_org", "warn", "Clients in no organisation", noOrg, noOrg.length);
  const active = (state.profiles || []).filter(p => p.active);
  const noHome = active.filter(p => !orgsOfPerson(p.email).length && !idx.platform.has(low(p.email))).map(p => p.email);
  if (noHome.length) add("person_without_org", "warn", "Active people in no organisation", noHome, noHome.length);
  const twoHomes = active.filter(p => orgsOfPerson(p.email).length > 1 && !idx.platform.has(low(p.email))).map(p => p.email);
  if (twoHomes.length) add("person_in_two", "warn", "People in more than one organisation who are not platform managers", twoHomes, twoHomes.length);

  // Roles given in a client of another organisation.
  const roleLeaks = (state.memberships || []).filter(m => m.portfolio !== "*" && outside(m.email, clientOfPortfolio(m.portfolio))).map(m => m.email + " (" + m.role + ", " + m.portfolio + ")");
  if (roleLeaks.length) add("role_outside_org", "fail", "Roles held in a client of another organisation", roleLeaks, roleLeaks.length);
  const wildcard = (state.memberships || []).filter(m => m.portfolio === "*" && !idx.platform.has(low(m.email))).map(m => m.email + " (" + m.role + ", every client)");
  if (wildcard.length) add("role_every_client", "fail", "Roles that cover every client, held by people who are not platform managers", wildcard, wildcard.length);

  // Open work routed across a boundary.
  const items = [];
  for (const a of state.assignments || []) {
    if (a.archived) continue;
    const cid = a.client || clientOfPortfolio(a.portfolio);
    for (const who of [a.reviewer, a.qc?.reviewer, a.medicalReviewer]) if (outside(who, cid)) items.push("PMID " + a.pmid + " to " + who);
  }
  if (items.length) add("work_outside_org", "fail", "Screening work given to someone in another organisation", items, items.length);
  const cases = [];
  for (const c of state.cases || []) {
    if (c.deletedAt) continue;
    const cid = clientOfPortfolio(c.portfolio);
    for (const who of [c.assignee, c.qcAssigned, c.medicalAssigned]) if (outside(who, cid)) cases.push("case " + (c.number || c.id) + " to " + who);
  }
  if (cases.length) add("case_outside_org", "fail", "Cases given to someone in another organisation", cases, cases.length);
  const teams = (state.allocTeams || []).filter(t => { const homes = new Set([t.de, t.qc, t.mr].filter(Boolean).flatMap(e => idx.platform.has(low(e)) ? [] : orgsOfPerson(e))); return homes.size > 1; }).map(t => [t.de, t.qc, t.mr].filter(Boolean).join(" + "));
  if (teams.length) add("team_across_orgs", "fail", "Allocation teams with members from different organisations", teams, teams.length);

  // Managers: in this release a manager sees every client. With more than one organisation that is a boundary in itself.
  const managers = active.filter(p => p.role === "manager" && !idx.platform.has(low(p.email))).map(p => p.email);
  if (orgs.length > 1 && managers.length) add("manager_sees_all", "warn", "Managers who are not platform managers still see every organisation's work in this release", managers, managers.length);

  const fails = out.filter(x => x.severity === "fail").length;
  return { organisations:orgs.length, checks:out, isolated:orgs.length <= 1 ? !fails : !fails && !managers.length,
    note:"Read-only. Nothing was moved. Isolation for screeners, QC and medical reviewers follows their client roles already; isolation between organisations' managers is not enforced in this release." };
}

// Onboarding: what a client still needs before its work can run end to end. Each line is ok, warn or fail, with where to fix it.
export function onboarding(state, client) {
  const c = typeof client === "string" ? (state.clients || []).find(x => x.id === client) : client;
  if (!c) return null;
  const lines = [], add = (label, status, detail, fix = "") => lines.push({ label, status, detail, fix });
  const name = low(c.name), molecules = (state.watches || []).filter(w => w.client === c.id || w.clientId === c.id);
  add("Molecules", molecules.length ? "ok" : "fail", molecules.length + " recorded", molecules.length ? "" : "Add the client's molecules in Clients.");
  const noQuery = molecules.filter(w => !String(w.query || "").trim()).map(w => w.molecule);
  if (molecules.length) add("Search strategy", noQuery.length ? "warn" : "ok", noQuery.length ? noQuery.length + " without a saved search" : "every molecule has one", noQuery.length ? "Molecules without a search use the default name search: " + noQuery.slice(0, 5).join(", ") + "." : "");
  const rsi = state.rsi || [], noRsi = molecules.filter(w => !rsi.some(r => low(r.product) === low(w.molecule))).map(w => w.molecule);
  if (molecules.length) add("Reference safety information", noRsi.length ? "warn" : "ok", noRsi.length ? noRsi.length + " without a reference document" : "every molecule has one", noRsi.length ? "Listedness cannot be proposed without it: " + noRsi.slice(0, 5).join(", ") + "." : "");
  const holders = role => (state.memberships || []).filter(m => m.role === role && (m.portfolio === "*" || low(m.portfolio) === name) && (state.profiles || []).some(p => p.email === m.email && p.active));
  const screeners = (state.profiles || []).filter(p => p.active && p.role !== "manager" && (Array.isArray(p.roles) ? holders("screener").some(m => m.email === p.email) : (!p.portfolio || low(p.portfolio) === name)));
  add("Screeners", screeners.length ? "ok" : "fail", screeners.length + " can screen", screeners.length ? "" : "Give someone the screener role for this client in Team.");
  add("QC reviewers", holders("qc").length ? "ok" : "fail", holders("qc").length + " assigned", holders("qc").length ? "" : "Give someone the QC role for this client in Team.");
  add("Medical reviewers", holders("medical_reviewer").length ? "ok" : "fail", holders("medical_reviewer").length + " assigned", holders("medical_reviewer").length ? "" : "Give someone the medical reviewer role for this client in Team.");
  add("Reporting clock", c.clock ? "ok" : "warn", c.clock ? "set for this client" : "standard days", c.clock ? "" : "Set the contract's own days in Clients, Reporting clock, if they differ.");
  const policy = (state.clientPolicies || []).some(p => p.client === c.id || low(p.client) === name);
  add("Reference policy", policy ? "ok" : "warn", policy ? "recorded" : "none", policy ? "" : "Record which reference applies per market in Reference safety, if the client has more than one.");
  const order = { fail:0, warn:1, ok:2 };
  lines.sort((a, b) => order[a.status] - order[b.status]);
  return { client:{ id:c.id, name:c.name }, ready:!lines.some(l => l.status === "fail"), lines };
}

// Tenant configuration in one read-only view: what applies to a client, and where it is set.
export function tenantConfig(state, client, { flags = [] } = {}) {
  const c = (state.clients || []).find(x => x.id === client);
  if (!c) return null;
  const name = low(c.name), molecules = (state.watches || []).filter(w => w.client === c.id || w.clientId === c.id);
  return {
    client:{ id:c.id, name:c.name },
    molecules:molecules.map(w => ({ molecule:w.molecule, search:String(w.query || "").trim() ? "saved search" : "default name search", queryVersion:w.queryVersion || null })),
    reportingClock:c.clock || null,
    referencePolicies:(state.clientPolicies || []).filter(p => p.client === c.id || low(p.client) === name).length,
    referenceDocuments:(state.rsi || []).filter(r => molecules.some(w => low(w.molecule) === low(r.product))).map(r => ({ product:r.product, market:r.market || "", version:r.version || "", effectiveDate:r.effectiveDate || "" })),
    qcPolicy:state.settings?.qcPolicy ? "shared policy (Settings, QC sampling)" : "default sampling",
    aiGateway:state.settings?.ai?.gateway ? "recorded (Settings, AI providers)" : "not recorded",
    roles:(state.memberships || []).filter(m => m.portfolio === "*" || low(m.portfolio) === name).map(m => ({ email:m.email, role:m.role, scope:m.portfolio === "*" ? "every client" : "this client" })),
    portal:c.portal ? { expires:c.portal.expires || "" } : null,
    flags,
  };
}
