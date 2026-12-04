"""One row per case, and one row per case and reaction, from a file that may repeat a case on several rows."""

from __future__ import annotations

import re

import pandas as pd

from .config import TRUTHY
from .ingest import Dataset

CRITERIA = ("death", "life_threatening", "hospitalisation", "disabling", "congenital", "other_serious")
SEX = {"1": "male", "m": "male", "male": "male", "2": "female", "f": "female", "female": "female"}
# FAERS age unit codes, and the words people type
AGE_UNIT_YEARS = {"801": 1.0, "year": 1.0, "years": 1.0, "yr": 1.0, "802": 1 / 12, "month": 1 / 12, "months": 1 / 12,
                  "803": 1 / 52, "week": 1 / 52, "weeks": 1 / 52, "804": 1 / 365, "day": 1 / 365, "days": 1 / 365,
                  "805": 1 / 8760, "hour": 1 / 8760, "hours": 1 / 8760, "800": 10.0, "decade": 10.0}
OUTCOME = {"1": "recovered/resolved", "2": "recovering/resolving", "3": "not recovered/not resolved",
           "4": "recovered/resolved with sequelae", "5": "fatal", "6": "unknown"}


def _flag(value: str) -> bool:
    return str(value).strip().lower() in TRUTHY


def _col(ds: Dataset, name: str) -> pd.Series:
    col = ds.columns.get(name)
    return ds.frame[col].astype(str).str.strip() if col else pd.Series([""] * len(ds.frame), index=ds.frame.index)


def age_band(age: str, unit: str) -> str:
    try:
        n = float(age)
    except ValueError:
        return "unknown"
    factor = AGE_UNIT_YEARS.get(str(unit).strip().lower(), 1.0 if not str(unit).strip() else None)
    if factor is None or n < 0:
        return "unknown"
    years = n * factor
    if years > 120:  # implausible ages are not guessed at
        return "unknown"
    return "under 2" if years < 2 else "2 to 17" if years < 18 else "18 to 64" if years < 65 else "65 and over"


def split_reactions(text: str) -> list[str]:
    """Several terms in one cell are separated by ';' or '|' (commas stay, because some PTs contain them)."""
    parts = [p.strip() for p in re.split(r"[;|]", str(text)) if p.strip()]
    return parts or []


def case_table(ds: Dataset) -> pd.DataFrame:
    f = pd.DataFrame({
        "case_id": _col(ds, "case_id"),
        "date": pd.to_datetime(_col(ds, "receive_date"), errors="coerce", format="mixed"),
        "serious_raw": _col(ds, "serious"),
        "expedited_raw": _col(ds, "expedited"),
        "sex": _col(ds, "sex").str.lower().map(lambda x: SEX.get(x, "unknown")),
        "age_band": [age_band(a, u) for a, u in zip(_col(ds, "age"), _col(ds, "age_unit"), strict=True)],
        "country": _col(ds, "country").where(_col(ds, "country") != "", _col(ds, "reporter_country")).replace("", "unknown"),
        **{c: _col(ds, c).map(_flag) for c in CRITERIA},
    })
    f = f[f["case_id"] != ""]
    grouped = f.groupby("case_id", sort=True)
    cases = grouped.agg(date=("date", "min"), sex=("sex", "first"), age_band=("age_band", "first"), country=("country", "first"),
                        **{c: (c, "max") for c in CRITERIA})
    # A case is serious when the seriousness column says so ("1" in FAERS, "2" means not serious) or any criterion is set.
    raw = grouped["serious_raw"].first().str.lower()
    cases["serious"] = raw.isin(TRUTHY) | cases[list(CRITERIA)].any(axis=1)
    cases["fatal"] = cases["death"]
    exp = grouped["expedited_raw"].first().str.lower()
    cases["expedited"] = exp.isin(TRUTHY) if "expedited" in ds.columns else cases["serious"]
    return cases.reset_index()


def reaction_table(ds: Dataset) -> pd.DataFrame:
    rows = []
    outcomes = _col(ds, "outcome")
    for cid, reaction, outcome in zip(_col(ds, "case_id"), _col(ds, "reaction"), outcomes, strict=True):
        if not cid:
            continue
        terms = split_reactions(reaction)
        outs = split_reactions(outcome)
        for i, term in enumerate(terms):
            o = outs[i] if i < len(outs) else (outs[0] if len(outs) == 1 else "")
            rows.append({"case_id": cid, "reaction": term, "outcome": OUTCOME.get(o.strip(), o.strip().lower() or "unknown")})
    return pd.DataFrame(rows, columns=["case_id", "reaction", "outcome"]).drop_duplicates()
