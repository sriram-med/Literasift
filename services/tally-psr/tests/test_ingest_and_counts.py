from pathlib import Path

import pandas as pd
import pytest

from tallypsr.evidence import count
from tallypsr.ingest import check, load
from tallypsr.tables import age_band, case_table, reaction_table, split_reactions


def test_columns_are_found_in_a_faers_style_export(xlsx: Path) -> None:
    ds = load(xlsx)
    assert ds.columns["case_id"] == "safetyreportid" and ds.columns["sex"] == "patient.patientsex"
    assert len(ds.sha256) == 64
    assert check(ds).ok


def test_missing_required_column_is_an_error(tmp_path: Path) -> None:
    p = tmp_path / "bad.csv"
    pd.DataFrame({"safetyreportid": ["1"], "receivedate": ["2026-01-01"]}).to_csv(p, index=False)
    res = check(load(p))
    assert not res.ok and "reaction" in res.errors[0]


def test_unsupported_and_absent_files_fail_clearly(tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError):
        load(tmp_path / "none.xlsx")
    (tmp_path / "x.json").write_text("{}")
    with pytest.raises(ValueError):
        load(tmp_path / "x.json")


def test_cases_are_counted_once_even_when_a_case_spans_rows(csv: Path) -> None:
    ds = load(csv)
    cases, rx = case_table(ds), reaction_table(ds)
    assert len(cases) == 8 and len(ds.frame) == 9
    s1 = rx[rx.case_id == "S-001"]
    assert sorted(s1.reaction) == ["Acute kidney injury", "Rash"]
    assert sorted(rx[rx.case_id == "S-004"].reaction) == ["Pruritus", "Rash"], "two terms in one cell are split"


def test_age_bands_never_guess() -> None:
    assert age_band("54", "801") == "18 to 64" and age_band("6", "802") == "under 2" and age_band("70", "years") == "65 and over"
    assert age_band("800", "801") == "unknown" and age_band("", "") == "unknown" and age_band("12", "furlong") == "unknown"
    assert split_reactions("Rash, maculopapular; Pruritus") == ["Rash, maculopapular", "Pruritus"]


def test_period_counts_with_evidence_and_cases(xlsx: Path) -> None:
    ds = load(xlsx)
    L, period = count(case_table(ds), reaction_table(ds), "2026-01-01", "2026-06-30", len(ds.frame))
    v = lambda i: L.get(i).value  # noqa: E731
    assert [v("cases.total"), v("cases.serious"), v("cases.non_serious"), v("cases.fatal"), v("cases.expedited")] == ["7", "5", "2", "1", "5"]
    assert v("reaction.rank.1") == "Acute kidney injury: 4"
    assert L.get("cases.fatal").cases == ("S-003",), "every figure lists the cases behind it"
    assert L.get("country.unknown").value == "1" and L.get("age.unknown").value == "1"
    assert "S-008" not in set(period.case_id), "a case outside the period is left out"
    assert v("trend.months") == "4" and L.get("trend.upper_limit") is not None
    assert len(L.sha256()) == 64


def test_duplicate_evidence_ids_are_refused() -> None:
    from tallypsr.evidence import Ledger
    L = Ledger(); L.add("x", 1, "test")
    with pytest.raises(ValueError):
        L.add("x", 2, "test")
