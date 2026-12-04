"""Synthetic ICSR exports only: no real patient, product report or case."""

from __future__ import annotations

import sys
from pathlib import Path

import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

ROWS = [
    # case, received, serious, death, hosp, expedited, sex, age, unit, country, reaction, outcome
    ("S-001", "2026-01-05", "1", "", "1", "1", "2", "54", "801", "IN", "Acute kidney injury", "1"),
    ("S-001", "2026-01-05", "1", "", "1", "1", "2", "54", "801", "IN", "Rash", "1"),  # same case, second row
    ("S-002", "2026-01-20", "2", "", "", "", "1", "70", "801", "US", "Rash", "2"),
    ("S-003", "2026-02-11", "1", "1", "", "1", "1", "800", "801", "", "Hepatic failure", "5"),  # implausible age, no country
    ("S-004", "2026-03-02", "2", "", "", "", "", "6", "802", "IN", "Rash; Pruritus", "1;1"),  # infant, two PTs in one cell
    ("S-005", "2026-04-15", "1", "", "1", "1", "2", "40", "801", "GB", "Acute kidney injury", "3"),
    ("S-006", "2026-04-18", "1", "", "1", "1", "2", "41", "801", "GB", "Acute kidney injury", "1"),
    ("S-007", "2026-04-22", "1", "", "1", "1", "1", "42", "801", "GB", "Acute kidney injury", "1"),
    ("S-008", "2025-12-30", "1", "", "1", "1", "1", "50", "801", "IN", "Out of period", "1"),
]
HEAD = ["safetyreportid", "receivedate", "serious", "seriousnessdeath", "seriousnesshospitalization", "fulfillexpeditecriteria",
        "patient.patientsex", "patient.patientonsetage", "patient.patientonsetageunit", "occurcountry", "patient.reaction.reactionmeddrapt", "patient.reaction.reactionoutcome"]


@pytest.fixture
def xlsx(tmp_path: Path) -> Path:
    p = tmp_path / "synthetic_icsr.xlsx"
    pd.DataFrame(ROWS, columns=HEAD).to_excel(p, index=False)
    return p


@pytest.fixture
def csv(tmp_path: Path) -> Path:
    p = tmp_path / "synthetic_icsr.csv"
    pd.DataFrame(ROWS, columns=HEAD).to_csv(p, index=False)
    return p
