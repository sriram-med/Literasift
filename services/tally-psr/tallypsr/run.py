"""A report run lives in one folder: the evidence, the section texts and their reviews, and the manifest. Every command reads and writes that folder."""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from pathlib import Path

from . import ENGINE
from .config import SECTIONS, Section
from .evidence import Evidence, Ledger, count
from .ingest import check, load
from .narrative import Writer, grounding, rules_text
from .tables import case_table, reaction_table

STATES = ("pending", "approved", "flagged", "edited")


def now() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


@dataclass
class SectionState:
    key: str
    title: str
    text: str
    source: str = "rules"  # rules | model:<name> | edited
    status: str = "pending"
    by: str = ""
    at: str = ""
    note: str = ""
    history: list[dict] = field(default_factory=list)


@dataclass
class Run:
    folder: Path
    manifest: dict
    ledger: Ledger
    sections: dict[str, SectionState]
    case_index: list[dict]

    # ---- persistence
    def save(self) -> None:
        self.folder.mkdir(parents=True, exist_ok=True)
        (self.folder / "manifest.json").write_text(json.dumps(self.manifest, indent=2))
        (self.folder / "evidence.json").write_text(json.dumps(self.ledger.to_json(), indent=2))
        (self.folder / "sections.json").write_text(json.dumps({k: asdict(s) for k, s in self.sections.items()}, indent=2))
        (self.folder / "cases.json").write_text(json.dumps(self.case_index, indent=2))

    @classmethod
    def open(cls, folder: str | Path) -> Run:
        f = Path(folder)
        if not (f / "manifest.json").exists():
            raise FileNotFoundError(f"{f} is not a report run (no manifest.json)")
        sections = {k: SectionState(**s) for k, s in json.loads((f / "sections.json").read_text()).items()}
        return cls(f, json.loads((f / "manifest.json").read_text()), Ledger.from_json(json.loads((f / "evidence.json").read_text())), sections, json.loads((f / "cases.json").read_text()))

    # ---- sections
    def section(self, key: str) -> tuple[Section, SectionState]:
        spec = next((s for s in SECTIONS if s.key == key), None)
        if spec is None or key not in self.sections:
            raise KeyError(f"Unknown section {key!r}; choose one of: {', '.join(s.key for s in SECTIONS)}")
        return spec, self.sections[key]

    def evidence_for(self, key: str) -> list[Evidence]:
        spec, _ = self.section(key)
        return self.ledger.scoped(spec.evidence)

    def rewrite(self, key: str, writer: Writer) -> tuple[bool, list[str], str]:
        """Ask a writer for the section. The text is kept only if every number in it is in the section's evidence."""
        spec, st = self.section(key)
        if not spec.ai_allowed:
            raise PermissionError(f"The {spec.title} section is never written by a model")
        text = writer.write(spec, self.evidence_for(key))
        bad = grounding(text, self.evidence_for(key))
        entry = {"at": now(), "event": "model_text", "writer": writer.name, "kept": not bad, "unsupported": bad}
        st.history.append(entry)
        if text and not bad:
            st.text, st.source, st.status, st.by, st.note = text, "model:" + writer.name, "pending", "", ""
        self.save()
        return (bool(text) and not bad), bad, text

    def review(self, key: str, decision: str, by: str, note: str = "", text: str | None = None, confirm_numbers: bool = False) -> list[str]:
        _, st = self.section(key)
        if decision not in ("approve", "flag", "edit"):
            raise ValueError("decision must be approve, flag or edit")
        if not by.strip():
            raise ValueError("Say who is reviewing (--by)")
        if decision == "flag" and len(note.strip()) < 3:
            raise ValueError("A flag needs a note saying what must change")
        unsupported: list[str] = []
        if decision == "edit":
            if not text or len(text.strip()) < 10:
                raise ValueError("An edit needs the new section text")
            unsupported = grounding(text, self.evidence_for(key)) if key != "actions" else []
            if unsupported and not confirm_numbers:
                raise ValueError("These numbers are not in the section's evidence: " + ", ".join(unsupported) + ". Correct them or pass --confirm-numbers")
            st.text, st.source = text.strip(), "edited"
        st.status = {"approve": "approved", "flag": "flagged", "edit": "edited"}[decision]
        st.by, st.at, st.note = by.strip(), now(), note.strip()
        st.history.append({"at": st.at, "event": decision, "by": st.by, "note": st.note, "unsupported_confirmed": unsupported})
        self.save()
        return unsupported

    @property
    def issuable(self) -> bool:
        return all(s.status == "approved" for s in self.sections.values())


def create(dataset: str, start: str, end: str, folder: str | Path, product: str = "", actions: str = "") -> tuple[Run, list[str]]:
    """Load and check the file, count everything for the period, and write a new run with rules narratives. Returns the run and the warnings."""
    ds = load(dataset)
    result = check(ds)
    if not result.ok:
        raise ValueError("The file cannot be used: " + "; ".join(result.errors))
    cases, reactions = case_table(ds), reaction_table(ds)
    ledger, period = count(cases, reactions, start, end, len(ds.frame), actions)
    sections = {s.key: SectionState(s.key, s.title, rules_text(s, ledger.scoped(s.evidence), actions)) for s in SECTIONS}
    rx = reactions.groupby("case_id")["reaction"].apply(lambda r: "; ".join(sorted(set(r)))).to_dict()
    index = [{"case_id": r.case_id, "received": r.date.strftime("%Y-%m-%d"), "serious": bool(r.serious), "fatal": bool(r.fatal), "expedited": bool(r.expedited),
              "sex": r.sex, "age_band": r.age_band, "country": r.country, "reactions": rx.get(r.case_id, "")} for r in period.sort_values(["date", "case_id"]).itertuples()]
    manifest = {"engine": ENGINE, "product": product, "dataset": Path(dataset).name, "dataset_sha256": ds.sha256, "period": [start, end],
                "columns": ds.columns, "warnings": result.warnings, "evidence_sha256": ledger.sha256(), "created_at": now(), "actions": actions}
    run = Run(Path(folder), manifest, ledger, sections, index)
    run.save()
    return run, result.warnings
