"""Section narratives: written by rules from the section's own evidence, or by a model whose text must pass the number check."""

from __future__ import annotations

import json
import re
import urllib.request
from dataclasses import dataclass
from typing import Protocol

from .config import Section, Settings
from .evidence import Evidence

NUMBER = re.compile(r"\d+(?:[.,]\d+)*")


def _v(ev: list[Evidence], id_: str) -> str:
    return next((e.value for e in ev if e.id == id_), "")


LABEL = re.compile(r"with (?:sex|age band|country|a reaction outcome of) (.+)$")


def _listing(ev: list[Evidence], prefix: str) -> str:
    """'female 3, male 2' for grouped counts; ranked reaction values ('Rash: 4') as they are."""
    out = []
    for e in ev:
        if not e.id.startswith(prefix):
            continue
        m = LABEL.search(e.provenance)
        out.append(f"{m.group(1)} {e.value}" if m else e.value)
    return ", ".join(out) if prefix in ("sex.", "age.", "country.", "outcome.") else "; ".join(out)


def rules_text(section: Section, ev: list[Evidence], actions: str = "") -> str:
    v = lambda i: _v(ev, i)  # noqa: E731
    total = v("cases.total")
    if section.key == "overview":
        if total in ("", "0"):
            return f"No case was received between {v('period.start')} and {v('period.end')}."
        top = v("reaction.rank.1")
        return (f"Between {v('period.start')} and {v('period.end')}, {total} cases were received. {v('cases.serious')} were serious "
                f"({v('cases.fatal')} fatal) and {v('cases.non_serious')} non-serious; {v('cases.expedited')} met expedited criteria."
                + (f" The most frequently reported reaction was {top.rsplit(': ', 1)[0]} ({top.rsplit(': ', 1)[1]} cases)." if top else ""))
    if section.key == "cases":
        return (f"Of {total} cases: by sex, {_listing(ev, 'sex.') or 'not recorded'}. By age, {_listing(ev, 'age.') or 'not recorded'}. "
                f"By country, {_listing(ev, 'country.') or 'not recorded'}.") if total not in ("", "0") else "There are no cases to describe."
    if section.key == "reactions":
        ranked = _listing(ev, "reaction.rank.")
        return (f"Reactions by number of cases: {ranked}. Outcomes: {_listing(ev, 'outcome.')}." if ranked else "No reaction was reported in the period.")
    if section.key == "serious":
        if v("cases.serious") in ("", "0"):
            return "No serious case was received in the period."
        crit = "; ".join(f"{e.id.split('.', 1)[1].replace('_', ' ')} {e.value}" for e in ev if e.id.startswith("criterion."))
        return (f"{v('cases.serious')} serious cases, {v('cases.fatal')} fatal; {v('cases.expedited')} met expedited criteria. "
                f"By criterion: {crit or 'not recorded'}. Serious reactions: {_listing(ev, 'serious_reaction.rank.') or 'none'}.")
    if section.key == "trend":
        months = "; ".join(f"{e.id[6:]} {e.value}" for e in ev if e.id.startswith("month."))
        if int(v("trend.months") or 0) < 4:
            return f"Cases by month: {months or 'none'}. Too few months to judge a change in reporting."
        return (f"Cases by month: {months}. Months above the usual range (upper limit {v('trend.upper_limit')}): {v('trend.high_months')}. "
                "This compares counts only; it is not a signal assessment.")
    if section.key == "actions":
        return actions.strip() or "No safety action was supplied for this period, and none is inferred."
    return ""


def grounding(text: str, ev: list[Evidence]) -> list[str]:
    """Numbers in the text that appear nowhere in the section's evidence (value, id or provenance). Empty means grounded."""
    allowed = {m.replace(",", "") for e in ev for m in NUMBER.findall(f"{e.value} {e.id} {e.provenance}")}
    return sorted({m.replace(",", "") for m in NUMBER.findall(text)} - allowed, key=lambda x: (len(x), x))


class Writer(Protocol):
    name: str

    def write(self, section: Section, ev: list[Evidence]) -> str: ...


INSTRUCTION = ("Write one section of a periodic drug safety report as one plain paragraph of at most 120 words. Use only the evidence "
               "items supplied. Copy every number exactly as given; do not add, subtract, round, estimate or infer numbers. Do not claim "
               "causality, expectedness, a safety signal or any regulatory action. Reply as JSON: {\"text\": \"...\"}.")


@dataclass
class ChatWriter:
    """Any OpenAI-compatible chat completions endpoint (OpenAI, OpenRouter, a local server)."""

    settings: Settings
    name: str = "chat"

    def write(self, section: Section, ev: list[Evidence]) -> str:
        if not self.settings.api_key:
            raise RuntimeError("TALLY_LLM_API_KEY is not set; use the rules narrative or set a key")
        payload = {"model": self.settings.model, "temperature": 0, "response_format": {"type": "json_object"},
                   "messages": [{"role": "system", "content": INSTRUCTION},
                                {"role": "user", "content": json.dumps({"section": section.title, "evidence": [{"id": e.id, "value": e.value, "provenance": e.provenance} for e in ev]})}]}
        req = urllib.request.Request(self.settings.base_url + "/chat/completions", data=json.dumps(payload).encode(),
                                     headers={"Content-Type": "application/json", "Authorization": "Bearer " + self.settings.api_key})
        with urllib.request.urlopen(req, timeout=self.settings.timeout_s) as resp:  # noqa: S310 (URL comes from settings)
            body = json.load(resp)
        content = body["choices"][0]["message"]["content"]
        try:
            return str(json.loads(content).get("text", "")).strip()
        except json.JSONDecodeError:
            return str(content).strip()


@dataclass
class OfflineWriter:
    """No network: returns the rules narrative, so the whole pipeline can run in CI."""

    name: str = "offline"

    def write(self, section: Section, ev: list[Evidence]) -> str:
        return rules_text(section, ev)
