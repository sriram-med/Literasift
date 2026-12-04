"""Column names, report sections and settings."""

from __future__ import annotations

import os
import re
from dataclasses import dataclass

# Canonical field -> accepted spellings (lower case). The first match in the file wins.
COLUMN_ALIASES: dict[str, tuple[str, ...]] = {
    "case_id": ("safetyreportid", "case_id", "case id", "caseid", "case number", "aer number", "report id"),
    "receive_date": ("receivedate", "receiptdate", "receive_date", "initial receipt date", "received", "awareness date"),
    "serious": ("serious", "seriousness", "is_serious"),
    "death": ("seriousnessdeath", "death"),
    "life_threatening": ("seriousnesslifethreatening", "life threatening", "life_threatening"),
    "hospitalisation": ("seriousnesshospitalization", "hospitalization", "hospitalisation"),
    "disabling": ("seriousnessdisabling", "disability", "disabling"),
    "congenital": ("seriousnesscongenitalanomali", "congenital anomaly", "congenital"),
    "other_serious": ("seriousnessother", "other medically important", "other_serious"),
    "expedited": ("fulfillexpeditecriteria", "expedited", "15 day", "fifteen_day"),
    "sex": ("patient_patientsex", "patientsex", "sex", "gender"),
    "age": ("patient_patientonsetage", "patientonsetage", "age"),
    "age_unit": ("patient_patientonsetageunit", "patientonsetageunit", "age unit", "age_unit"),
    "country": ("occurcountry", "country", "country of occurrence"),
    "reporter_country": ("primarysource_reportercountry", "reportercountry", "reporter country"),
    "reaction": ("patient_reaction_reactionmeddrapt", "reactionmeddrapt", "reaction", "preferred term", "pt"),
    "outcome": ("patient_reaction_reactionoutcome", "reactionoutcome", "outcome"),
}
REQUIRED = ("case_id", "receive_date", "reaction")

# A section is scoped to the evidence ids its pattern matches; it never sees anything else.
@dataclass(frozen=True)
class Section:
    key: str
    title: str
    evidence: re.Pattern[str]
    ai_allowed: bool = True


SECTIONS: tuple[Section, ...] = (
    Section("overview", "Overview of the period", re.compile(r"^(period\.|cases\.(total|serious|non_serious|fatal|expedited)$|rows\.total$|reaction\.rank\.1$)")),
    Section("cases", "Case characteristics", re.compile(r"^(cases\.|sex\.|age\.|country\.)")),
    Section("reactions", "Reactions and outcomes", re.compile(r"^(reaction\.|outcome\.)")),
    Section("serious", "Serious and expedited cases", re.compile(r"^(cases\.(serious|fatal|expedited)$|criterion\.|serious_reaction\.)")),
    Section("trend", "Reporting over time", re.compile(r"^(month\.|trend\.)")),
    Section("actions", "Safety actions", re.compile(r"^actions\."), ai_allowed=False),
)

TRUTHY = {"1", "true", "yes", "y", "serious", "t"}


@dataclass(frozen=True)
class Settings:
    base_url: str
    api_key: str
    model: str
    timeout_s: float

    @classmethod
    def from_env(cls) -> Settings:
        return cls(
            base_url=os.environ.get("TALLY_LLM_BASE_URL", "https://api.openai.com/v1").rstrip("/"),
            api_key=os.environ.get("TALLY_LLM_API_KEY", ""),
            model=os.environ.get("TALLY_LLM_MODEL", "gpt-4o-mini"),
            timeout_s=float(os.environ.get("TALLY_LLM_TIMEOUT_S", "60")),
        )
