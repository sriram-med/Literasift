// Feature flags (enterprise release E1). Each flag has a safe default; a manager can switch it in Settings, and every change is audited.
// Flags are stored in the operational state as settings.flags = { id: true|false }. An unknown id is ignored, so removing a flag later is safe.
export const FLAGS = [
  { id:"continuous_surveillance", area:"Surveillance", default:false,
    label:"Continuous surveillance every 15 minutes",
    description:"Between the scheduled pulls, every molecule's saved search is run for the last three days of articles added to PubMed, so new articles reach the queue within about 15 minutes. The scheduled (weekly) pull still runs in full and reconciles independently: discovery never counts as coverage." },
  { id:"completeness_report", area:"Surveillance", default:true,
    label:"Surveillance completeness report",
    description:"In Background tasks: per molecule, the articles the scheduled pull found against those recovered later, the windows awaiting a retry, and how long PubMed took to index each article. Read-only; it makes no PubMed calls." },
  { id:"clinical_insights", area:"Medical intelligence", default:true,
    label:"Clinical context and Insights dashboard",
    description:"Time to onset and temporal relationship, route of administration (E2B route terms) and product combinations, read from the article or the case fields with the passage they came from; shown on queue cards, in the case workspace and on the Insights dashboard. Context for the reviewer, never a causality assessment." },
  { id:"indication_check", area:"Medical intelligence", default:true,
    label:"Indication and approved-use check",
    description:"Reads the indication from the article (sentences naming the drug) or the case product field and checks it against the Indications and Usage section of the US label (openFDA), quoting the label sentence. A reported use the label does not name is flagged for review as a possible off-label use; the EU SmPC and other markets can differ." },
  { id:"placebo_context", area:"Medical intelligence", default:true,
    label:"Placebo-adjusted frequency in the case workspace",
    description:"Per event, the share of reports on the drug above placebo, from placebo-controlled trials with results on ClinicalTrials.gov (Mantel–Haenszel). Context for the assessor only." },
  { id:"interaction_check", area:"Medical intelligence", default:true,
    label:"Drug interaction check in the case workspace",
    description:"For a case with several drugs, each pair is checked against the FDA labels' interaction, contraindication and warning sections." },
  { id:"lookback_reconciliation", area:"Surveillance", default:true,
    label:"Look-back reconciliation for every client",
    description:"Once a day, each molecule's saved search is run again over a look-back window on the client's own date basis (continuous 3 days, daily 7, weekly 30, monthly 90; publication-date clients keep 60), split so no answer is cut at 10,000, and any article not held yet is imported. Articles PubMed dates late are therefore still pulled. Nothing already reviewed is changed." },
  { id:"multi_date_lookback", area:"Surveillance", default:false,
    label:"Look-back also searches entry, MeSH and publication dates",
    description:"The look-back runs the saved search on the date added to PubMed, the entry date, the MeSH date and the publication date, and imports the union, recording which date found each article. Finds more articles than the date added alone (for example 34 against 19 for one molecule-week); switch on per agreement with the client." },
  { id:"eastern_day_boundary", area:"Surveillance", default:false,
    label:"Weekly pull waits for PubMed's day to end",
    description:"PubMed dates records in US Eastern time. When on, the newest day a scheduled pull searches is the last day that has ended in US Eastern time (plus two hours), so the end of Sunday is not cut off by a Monday-morning India run; the look-back catches it otherwise." },
  { id:"v3_api", area:"Platform (3.0)", default:true,
    label:"LiteraSift 3.0 data API",
    description:"Read-only, paginated canonical views at /api/v3 (reviews, articles, the data contract and the lifecycle check). The existing screens do not depend on it; switching it off makes those routes return 403." },
  { id:"lifecycle_events", area:"Platform (3.0)", default:true,
    label:"Workflow lifecycle events",
    description:"Every change of a review item's or case's workflow state (from any screen, bulk action or automation) is recorded as an event in a daily log outside the main data, and moves the workflow does not expect are flagged for managers. It records only; it never blocks a change." },
  { id:"workspace_v3", area:"Platform (3.0)", default:true,
    label:"LiteraSift 3.0 review workspace",
    description:"The 3.0 additions to the screens: article tabs, focus mode and an adjustable split in the review window, the stored PDF shown beside the decision, unsaved-draft recovery with a warning when someone else changed the article, and the Repository and lifecycle board. Switching it off returns the screens to 2.x." },
  { id:"allocation_preview", area:"Platform (3.0)", default:true,
    label:"Allocation preview",
    description:"Before an allocation is saved, the manager sees how many articles it moves, what it skips and each person's open work before and after against their capacity, and confirms or cancels." },
  { id:"qc_policy", area:"Platform (3.0)", default:true,
    label:"QC sampling policy per client and for new screeners",
    description:"QC sampling can be set per client (sampling rate, whether every rejection and every potential ICSR is checked) and at a higher rate for screeners with few decisions so far. Where nothing is set, the global QC settings apply exactly as before. Switching it off ignores the policy." },
  { id:"exception_inbox", area:"Platform (3.0)", default:true,
    label:"Exceptions and bottlenecks",
    description:"A manager view of work that needs attention (overdue, stuck in one stage, returned by QC and not reworked, waiting long for full text, without an owner, or in an inconsistent workflow state) and of where work piles up by stage and by person." },
  { id:"live_sync", area:"Platform (3.0)", default:true,
    label:"Notice of changes by others",
    description:"While the app is open and visible, it checks every 30 seconds whether anyone else has changed the data and, if so, offers to refresh. It never reloads on its own, so nothing being typed is lost." },
  { id:"query_governance", area:"Coverage closeout (pilot)", default:false,
    label:"Query governance: propose, compare, approve",
    description:"An edited molecule search becomes a proposed version that never runs in a pull. A manager compares it with the current search on the same dates and date basis (added and lost PMIDs, failed or truncated windows, alert e-mail discrepancies), then approves it with an effective date or rejects it. Rolling back creates a new version." },
  { id:"coverage_certificate", area:"Coverage closeout (pilot)", default:false,
    label:"Coverage certificate and exception queue",
    description:"The Closeout tab: per client, molecule, query version, date basis and window, whether the executed search was independently verified as an exact PMID set. Every uncertified window becomes an owned, dated exception with a reason code, a bounded retry and its history. Pasted PMIDs and continuous discovery never certify coverage." },
  { id:"frozen_pack", area:"Coverage closeout (pilot)", default:false,
    label:"Frozen client pack with issue blockers",
    description:"An issued client pack is built from one frozen snapshot (rows, decisions, QC, evidence hashes, query versions, exceptions, template version) stored with its hash; Word, workbook, reconciliation and summary all come from it. Unresolved coverage exceptions block the issue unless policy allows accepting them with an approver and rationale. A revision lists what changed in decisions and evidence, not only PMIDs." },
];
const byId = new Map(FLAGS.map(f => [f.id, f]));
export function flagOn(state, id) {
  const f = byId.get(id); if (!f) return false;
  const v = state?.settings?.flags?.[id];
  return typeof v === "boolean" ? v : f.default;
}
export function flagList(state) {
  return FLAGS.map(f => ({ ...f, on:flagOn(state, f.id), changed:typeof state?.settings?.flags?.[f.id] === "boolean" }));
}
export function isFlag(id) { return byId.has(id); }
