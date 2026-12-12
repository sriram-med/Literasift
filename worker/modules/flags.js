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
