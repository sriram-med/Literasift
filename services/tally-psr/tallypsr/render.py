"""The report as Markdown: sections with their review status, the case index, the traceability appendix and the manifest."""

from __future__ import annotations

from .config import SECTIONS
from .run import Run


def _cell(x: object) -> str:
    return str(x).replace("|", "\\|").replace("\n", " ")


def markdown(run: Run, draft: bool = False) -> str:
    if not draft and not run.issuable:
        waiting = [s.title for s in run.sections.values() if s.status != "approved"]
        raise PermissionError("Not every section is approved: " + ", ".join(waiting) + ". Render with --draft to read it meanwhile.")
    m = run.manifest
    out = [f"# Periodic safety report{': ' + m['product'] if m.get('product') else ''}", "",
           f"Reporting period: {m['period'][0]} to {m['period'][1]}  ", f"Source file: {m['dataset']} (SHA-256 {m['dataset_sha256'][:16]}…)  ",
           ("Status: DRAFT — not every section is approved." if not run.issuable or draft else "Status: every section approved by a reviewer."), ""]
    if m.get("warnings"):
        out += ["> Data notes: " + " ".join(m["warnings"]), ""]
    for spec in SECTIONS:
        st = run.sections[spec.key]
        if st.source == "rules":
            origin = "written by rules from this section's evidence"
        elif st.source == "edited":
            origin = f"edited by {st.by}"
        else:
            origin = f"written by a model ({st.source.partition(':')[2] or st.source}) from this section's evidence; every number checked"
        out += [f"## {spec.title}", "", st.text, "", f"_Narrative {origin}. Review: {st.status}{' by ' + st.by if st.by else ''}{' on ' + st.at[:10] if st.at else ''}{' — ' + st.note if st.note else ''}._", ""]
    out += ["## Case index", "", "| Case | Received | Serious | Fatal | Expedited | Sex | Age | Country | Reactions |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- |"]
    out += ["| " + " | ".join(_cell(c[k]) if not isinstance(c[k], bool) else ("Yes" if c[k] else "No") for k in ("case_id", "received", "serious", "fatal", "expedited", "sex", "age_band", "country", "reactions")) + " |" for c in run.case_index]
    out += ["", "## Appendix: where every number comes from", ""]
    for spec in SECTIONS:
        out += [f"### {spec.title}", "", "| Evidence | Value | How it was counted | Cases |", "| --- | --- | --- | --- |"]
        for e in run.evidence_for(spec.key):
            out.append(f"| {_cell(e.id)} | {_cell(e.value)} | {_cell(e.provenance)} | {_cell(', '.join(e.cases[:15]) + (' …' if len(e.cases) > 15 else ''))} |")
        out.append("")
    out += ["### Manifest", "", f"- Engine: {m['engine']}", f"- Evidence SHA-256: {m['evidence_sha256']}", f"- Dataset SHA-256: {m['dataset_sha256']}", f"- Created: {m['created_at']}",
            "- Method: figures are counted by code; each section sees only its own evidence; model text is kept only when every number in it is in that evidence; a person reviews every section.", ""]
    return "\n".join(out)
