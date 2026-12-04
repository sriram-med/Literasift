"""Reading an ICSR export (xlsx or csv), finding its columns and checking it before anything is counted."""

from __future__ import annotations

import hashlib
from dataclasses import dataclass, field
from pathlib import Path

import pandas as pd

from .config import COLUMN_ALIASES, REQUIRED


@dataclass
class Dataset:
    frame: pd.DataFrame
    columns: dict[str, str]  # canonical field -> column in the file
    sha256: str
    path: str


@dataclass
class Check:
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not self.errors


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 16), b""):
            digest.update(block)
    return digest.hexdigest()


def resolve_columns(names: list[str]) -> dict[str, str]:
    """Match the file's headers to canonical fields, ignoring case, spaces and dots."""
    lookup = {str(n).strip().lower().replace(".", "_"): str(n) for n in names}
    found: dict[str, str] = {}
    for canonical, aliases in COLUMN_ALIASES.items():
        for alias in aliases:
            key = alias.replace(".", "_")
            if key in lookup:
                found[canonical] = lookup[key]
                break
    return found


def load(path: str | Path) -> Dataset:
    p = Path(path)
    if not p.exists():
        raise FileNotFoundError(f"No such file: {p}")
    if p.suffix.lower() in (".xlsx", ".xlsm"):
        frame = pd.read_excel(p, dtype=str)
    elif p.suffix.lower() in (".csv", ".txt"):
        frame = pd.read_csv(p, dtype=str)
    else:
        raise ValueError(f"Unsupported file type {p.suffix!r}: use .xlsx or .csv")
    frame = frame.fillna("")
    return Dataset(frame=frame, columns=resolve_columns(list(frame.columns)), sha256=file_sha256(p), path=str(p))


def check(ds: Dataset) -> Check:
    """Errors stop the run; warnings are written into the report so nobody has to rediscover them."""
    result = Check()
    missing = [c for c in REQUIRED if c not in ds.columns]
    if missing:
        result.errors.append("Required columns not found: " + ", ".join(missing))
        return result
    f = ds.frame
    ids = f[ds.columns["case_id"]].str.strip()
    if (ids == "").any():
        result.errors.append(f"{int((ids == '').sum())} row(s) have no case id")
    dates = pd.to_datetime(f[ds.columns["receive_date"]].str.strip(), errors="coerce", format="mixed")
    bad = int(dates.isna().sum())
    if bad:
        result.warnings.append(f"{bad} row(s) have a receive date that cannot be read; they are left out of the period")
    if "serious" not in ds.columns:
        result.warnings.append("No seriousness column: seriousness is taken from the individual criteria flags only")
    if "country" not in ds.columns and "reporter_country" not in ds.columns:
        result.warnings.append("No country column: every case is counted as country unknown")
    per_case = f.groupby(ids)[ds.columns["receive_date"]].nunique()
    if (per_case > 1).any():
        result.warnings.append(f"{int((per_case > 1).sum())} case(s) carry more than one receive date; the earliest is used")
    return result
