"""Command line: tally-psr check | create | write | review | status | render."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from .config import SECTIONS, Settings
from .ingest import check, load
from .narrative import ChatWriter, OfflineWriter
from .render import markdown
from .run import Run, create


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="tally-psr", description="Periodic safety reports where every number is counted by code.")
    sub = p.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("check", help="read a file and report its columns, errors and warnings")
    c.add_argument("dataset")
    n = sub.add_parser("create", help="count a period and start a report run")
    n.add_argument("dataset"); n.add_argument("--from", dest="start", required=True); n.add_argument("--to", dest="end", required=True)
    n.add_argument("--out", required=True, help="folder for the run"); n.add_argument("--product", default=""); n.add_argument("--actions", default="", help="safety actions taken in the period")
    w = sub.add_parser("write", help="ask a model to rewrite a section (kept only if every number is in its evidence)")
    w.add_argument("run"); w.add_argument("section", choices=[s.key for s in SECTIONS]); w.add_argument("--offline", action="store_true")
    r = sub.add_parser("review", help="approve, flag or edit a section")
    r.add_argument("run"); r.add_argument("decision", choices=["approve", "flag", "edit"]); r.add_argument("section", choices=[s.key for s in SECTIONS])
    r.add_argument("--by", required=True); r.add_argument("--note", default=""); r.add_argument("--text"); r.add_argument("--confirm-numbers", action="store_true")
    s = sub.add_parser("status", help="list the sections and their review state"); s.add_argument("run")
    o = sub.add_parser("render", help="write the report as Markdown"); o.add_argument("run"); o.add_argument("--draft", action="store_true"); o.add_argument("--out")
    a = p.parse_args(argv)
    try:
        if a.cmd == "check":
            ds = load(a.dataset); res = check(ds)
            print(f"{len(ds.frame)} rows · columns: " + ", ".join(f"{k}={v}" for k, v in ds.columns.items()))
            for e in res.errors: print("ERROR  " + e)
            for x in res.warnings: print("NOTE   " + x)
            return 0 if res.ok else 2
        if a.cmd == "create":
            run, warnings = create(a.dataset, a.start, a.end, a.out, a.product, a.actions)
            print(f"Run written to {run.folder}: {run.ledger.get('cases.total').value} cases in the period, {len(run.ledger.items)} evidence items.")
            for x in warnings: print("NOTE   " + x)
            return 0
        run = Run.open(a.run)
        if a.cmd == "write":
            kept, bad, text = run.rewrite(a.section, OfflineWriter() if a.offline else ChatWriter(Settings.from_env()))
            print(("Kept. " if kept else "Not kept: numbers not in the evidence: " + ", ".join(bad) + ". The previous text stays.\n") + text)
            return 0 if kept else 3
        if a.cmd == "review":
            run.review(a.section, a.decision, a.by, a.note, a.text, a.confirm_numbers)
            print(f"{a.section}: {run.sections[a.section].status}")
            return 0
        if a.cmd == "status":
            for k, st in run.sections.items(): print(f"{k:10} {st.status:9} {st.source:14} {st.by}")
            print("Ready to issue." if run.issuable else "Not ready: every section must be approved.")
            return 0
        if a.cmd == "render":
            text = markdown(run, draft=a.draft)
            if a.out: Path(a.out).write_text(text); print(f"Written to {a.out}")
            else: sys.stdout.write(text)
            return 0
    except (ValueError, KeyError, PermissionError, FileNotFoundError, RuntimeError) as err:
        print("Error: " + str(err), file=sys.stderr)
        return 1
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
