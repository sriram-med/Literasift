from pathlib import Path

import pytest

from tallypsr.cli import main
from tallypsr.config import SECTIONS, Section
from tallypsr.evidence import Evidence
from tallypsr.narrative import grounding
from tallypsr.render import markdown
from tallypsr.run import Run, create


class FixedWriter:
    def __init__(self, text: str) -> None:
        self.text, self.name = text, "fixed"

    def write(self, section: Section, ev: list[Evidence]) -> str:
        return self.text


def test_grounding_accepts_only_numbers_from_the_evidence() -> None:
    ev = [Evidence("cases.total", "7", "count"), Evidence("cases.expedited", "5", "expedited (15-day) criteria")]
    assert grounding("Seven cases: 7 in all, 5 expedited within 15 days.", ev) == []
    assert grounding("Of 7 cases, 9 were serious and 1,200 rows.", ev) == ["9", "1200"]


def test_a_run_from_file_to_issued_report(xlsx: Path, tmp_path: Path) -> None:
    run, warnings = create(str(xlsx), "2026-01-01", "2026-06-30", tmp_path / "run", product="synthetic product")
    assert set(run.sections) == {s.key for s in SECTIONS}
    assert "7 cases were received" in run.sections["overview"].text
    assert "No safety action was supplied" in run.sections["actions"].text
    assert all(e.id.startswith(("reaction.", "outcome.")) for e in run.evidence_for("reactions")), "a section sees only its own evidence"

    kept, bad, _ = run.rewrite("overview", FixedWriter("There were 7 cases, of which 11 were serious."))
    assert not kept and bad == ["11"] and run.sections["overview"].source == "rules", "a model text with a new number is not kept"
    kept, bad, _ = run.rewrite("overview", FixedWriter("Seven cases were received (7); 5 were serious and 1 was fatal."))
    assert kept and run.sections["overview"].source == "model:fixed"
    with pytest.raises(PermissionError):
        run.rewrite("actions", FixedWriter("No action."))

    with pytest.raises(PermissionError):
        markdown(run)
    with pytest.raises(ValueError):
        run.review("trend", "edit", "reviewer@example.org", text="Reporting rose to 40 cases in April.")
    with pytest.raises(ValueError):
        run.review("trend", "flag", "reviewer@example.org", note="")
    for s in SECTIONS:
        run.review(s.key, "approve", "reviewer@example.org")
    reopened = Run.open(tmp_path / "run")
    assert reopened.issuable
    md = markdown(reopened)
    assert "Status: every section approved" in md and "S-003" in md and "S-008" not in md
    assert "## Appendix: where every number comes from" in md and "cases.fatal | 1 |" in md
    assert reopened.manifest["evidence_sha256"] == reopened.ledger.sha256()


def test_command_line(xlsx: Path, tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    out = tmp_path / "cli-run"
    assert main(["check", str(xlsx)]) == 0
    assert main(["create", str(xlsx), "--from", "2026-01-01", "--to", "2026-06-30", "--out", str(out), "--actions", "Label updated in March."]) == 0
    assert main(["write", str(out), "overview", "--offline"]) == 0
    assert main(["render", str(out)]) == 1, "issue is refused until every section is approved"
    for s in SECTIONS:
        assert main(["review", str(out), "approve", s.key, "--by", "reviewer@example.org"]) == 0
    target = tmp_path / "report.md"
    assert main(["render", str(out), "--out", str(target)]) == 0
    assert "Label updated in March." in target.read_text()
    assert main(["status", str(out)]) == 0 and "Ready to issue." in capsys.readouterr().out
