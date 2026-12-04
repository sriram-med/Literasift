"""Every figure in a report is an evidence item: an id, the exact value to print, how it was counted and the cases behind it."""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import asdict, dataclass, field

import pandas as pd

from . import ENGINE
from .tables import CRITERIA


@dataclass(frozen=True)
class Evidence:
    id: str
    value: str
    provenance: str
    cases: tuple[str, ...] = ()


@dataclass
class Ledger:
    items: list[Evidence] = field(default_factory=list)

    def add(self, id_: str, value: object, how: str, cases: list[str] | tuple[str, ...] = ()) -> None:
        if any(e.id == id_ for e in self.items):
            raise ValueError(f"Duplicate evidence id {id_}")
        shown = f"{value:,}" if isinstance(value, int) and not isinstance(value, bool) else str(value)
        self.items.append(Evidence(id_, shown, f"{ENGINE} {how}", tuple(sorted(cases))))

    def get(self, id_: str) -> Evidence | None:
        return next((e for e in self.items if e.id == id_), None)

    def scoped(self, pattern: re.Pattern[str]) -> list[Evidence]:
        return [e for e in self.items if pattern.search(e.id)]

    def sha256(self) -> str:
        return hashlib.sha256(json.dumps([asdict(e) for e in self.items], sort_keys=True).encode()).hexdigest()

    def to_json(self) -> list[dict]:
        return [{**asdict(e), "cases": list(e.cases)} for e in self.items]

    @classmethod
    def from_json(cls, rows: list[dict]) -> Ledger:
        return cls([Evidence(r["id"], r["value"], r["provenance"], tuple(r.get("cases", []))) for r in rows])


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", str(text).lower()).strip("_") or "unknown"


def _median(values: list[int]) -> float:
    s = sorted(values)
    m = len(s) // 2
    return float(s[m]) if len(s) % 2 else (s[m - 1] + s[m]) / 2 if s else 0.0


def count(cases: pd.DataFrame, reactions: pd.DataFrame, start: str, end: str, rows_in_file: int, actions: str = "") -> tuple[Ledger, pd.DataFrame]:
    """Counts for the period [start, end]. Returns the ledger and the cases in the period."""
    s, e = pd.Timestamp(start), pd.Timestamp(end)
    period = cases[(cases["date"] >= s) & (cases["date"] <= e)].copy()
    ids = set(period["case_id"])
    rx = reactions[reactions["case_id"].isin(ids)]
    L = Ledger()
    ids_of = lambda frame: list(frame["case_id"])  # noqa: E731
    L.add("period.start", start, "reporting period start (receive date)")
    L.add("period.end", end, "reporting period end (receive date)")
    L.add("rows.total", rows_in_file, "rows in the file, all periods; one case may span several rows")
    L.add("cases.total", len(period), "distinct case ids received in the period", ids_of(period))
    ser = period[period["serious"]]
    L.add("cases.serious", len(ser), "cases with seriousness set or any seriousness criterion", ids_of(ser))
    L.add("cases.non_serious", len(period) - len(ser), "cases without seriousness", ids_of(period[~period["serious"]]))
    L.add("cases.fatal", int(period["fatal"].sum()), "cases with death as a criterion", ids_of(period[period["fatal"]]))
    exp = period[period["expedited"]]
    L.add("cases.expedited", len(exp), "cases meeting expedited (15-day) criteria as recorded in the file, else serious cases", ids_of(exp))
    for crit in CRITERIA:
        hit = period[period[crit]]
        if len(hit):
            L.add("criterion." + crit, len(hit), f"serious cases with the criterion {crit.replace('_', ' ')}", ids_of(hit))
    for prefix, column, limit in (("sex", "sex", 5), ("age", "age_band", 6), ("country", "country", 10)):
        counts = period.groupby(column)["case_id"].apply(list).sort_index()
        for key, members in sorted(counts.items(), key=lambda kv: (-len(kv[1]), kv[0]))[:limit]:
            L.add(f"{prefix}.{slug(key)}", len(members), f"cases with {column.replace('_', ' ')} {key}", members)
    by_rx = rx.groupby("reaction")["case_id"].apply(lambda s: sorted(set(s)))
    for rank, (term, members) in enumerate(sorted(by_rx.items(), key=lambda kv: (-len(kv[1]), kv[0]))[:10], start=1):
        L.add(f"reaction.rank.{rank}", f"{term}: {len(members)}", "cases reporting the reaction, ranked", members)
    ser_rx = rx[rx["case_id"].isin(set(ser["case_id"]))].groupby("reaction")["case_id"].apply(lambda s: sorted(set(s)))
    for rank, (term, members) in enumerate(sorted(ser_rx.items(), key=lambda kv: (-len(kv[1]), kv[0]))[:10], start=1):
        L.add(f"serious_reaction.rank.{rank}", f"{term}: {len(members)}", "serious cases reporting the reaction, ranked", members)
    by_out = rx.groupby("outcome")["case_id"].apply(lambda s: sorted(set(s)))
    for term, members in sorted(by_out.items(), key=lambda kv: (-len(kv[1]), kv[0]))[:8]:
        L.add(f"outcome.{slug(term)}", len(members), f"cases with a reaction outcome of {term}", members)
    months = period.assign(month=period["date"].dt.strftime("%Y-%m")).groupby("month")["case_id"].apply(list).sort_index()
    for month, members in months.items():
        L.add(f"month.{month}", len(members), f"cases received in {month}", members)
    counts = [len(m) for m in months.values]
    med = _median(counts)
    mad = _median([abs(c - med) for c in counts]) * 1.4826
    upper = round(med + 2 * max(mad, 1.0), 2)
    high = [m for m, members in months.items() if len(members) > upper]
    L.add("trend.months", len(counts), "months with at least one case")
    L.add("trend.upper_limit", upper, "median monthly count + 2 x scaled MAD (floor 1); robust to the spike it looks for")
    L.add("trend.high_months", ", ".join(high) if high and len(counts) >= 4 else "none", "months above the upper limit; needs 4 months to judge")
    L.add("actions.supplied", "yes" if actions.strip() else "no", "safety actions supplied by the person running the report")
    return L, period
