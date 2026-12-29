#!/usr/bin/env python3
"""Validate a checked-out GitHub EOD archive locally. No NSE/MCP/vendor requests."""
import csv
import datetime as dt
import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

IST = dt.timezone(dt.timedelta(hours=5, minutes=30))
MIN_EQ = 1000


def file_for(bhav: Path, day: str) -> Path:
    parsed = dt.date.fromisoformat(day)
    return bhav / f"sec_bhavdata_full_{parsed:%d%m%Y}.csv"


def validate_bhavcopy(path: Path, expected_day: str) -> tuple[int, str]:
    raw = path.read_bytes()
    text = raw.decode("utf-8-sig")
    reader = csv.DictReader(text.splitlines())
    if not reader.fieldnames:
        raise ValueError("Empty bhavcopy header")
    reader.fieldnames = [x.strip().lstrip("\ufeff") for x in reader.fieldnames]
    required = {"SYMBOL", "SERIES", "DATE1", "OPEN_PRICE", "HIGH_PRICE", "LOW_PRICE", "CLOSE_PRICE", "TTL_TRD_QNTY"}
    if not required.issubset(reader.fieldnames):
        raise ValueError("Unexpected published bhavcopy schema")
    symbols = set()
    for row in reader:
        if str(row.get("SERIES") or "").strip().upper() != "EQ":
            continue
        symbol = str(row.get("SYMBOL") or "").strip().upper()
        if not re.fullmatch(r"[A-Z0-9&_.-]{1,40}", symbol):
            continue
        day = dt.datetime.strptime(str(row.get("DATE1") or "").strip(), "%d-%b-%Y").date().isoformat()
        if day != expected_day:
            raise ValueError("Bhavcopy date mismatch")
        try:
            values = [float(str(row.get(k) or "").replace(",", "")) for k in
                      ("OPEN_PRICE", "HIGH_PRICE", "LOW_PRICE", "CLOSE_PRICE", "TTL_TRD_QNTY")]
        except ValueError:
            continue
        if not all(v == v and abs(v) != float("inf") for v in values):
            continue
        opn, high, low, close, volume = values
        if min(opn, high, low, close) <= 0 or low > min(opn, close) or high < max(opn, close) or volume < 0:
            continue
        if symbol in symbols:
            raise ValueError("Duplicate EQ symbol: " + symbol)
        symbols.add(symbol)
    if len(symbols) < MIN_EQ:
        raise ValueError(f"Insufficient EQ coverage for {expected_day}: {len(symbols)}")
    return len(symbols), hashlib.sha256(raw).hexdigest()


def build_report(repo: Path, source_commit: str, now: dt.datetime | None = None) -> dict:
    repo = Path(repo)
    bhav = repo / "bhav"
    index_path = bhav / "index.json"
    if not index_path.is_file():
        raise ValueError("GitHub EOD mirror is missing bhav/index.json")
    if not re.fullmatch(r"[0-9a-f]{40}", str(source_commit or "")):
        raise ValueError("GitHub source commit must be pinned")
    index = json.loads(index_path.read_text(encoding="utf-8"))
    dates = sorted({dt.date.fromisoformat(str(x)).isoformat() for x in index.get("dates", [])})
    if len(dates) < 405:
        raise ValueError(f"Published EOD archive has fewer than 405 sessions: {len(dates)}")
    latest = dates[-1]
    current = (now or dt.datetime.now(IST)).astimezone(IST)
    age = (current.date() - dt.date.fromisoformat(latest)).days
    recent = dates[-5:]
    digests, checks = {}, {}
    for day in recent:
        path = file_for(bhav, day)
        count, digest = validate_bhavcopy(path, day)
        digests[day] = digest
        checks[day] = {"eq_symbols": count, "sha256": digest, "status": "available"}
    status = "available" if 0 <= age <= 4 and len(checks) == 5 else "stale"
    return {
        "schema": 1, "diagnostic_version": "5.0",
        "checked_at_utc": current.astimezone(dt.timezone.utc).isoformat(),
        "status": status, "provider": "SandeepMandhan/ekdost-nse-data",
        "source_commit": source_commit, "source_type": "published_github_eod_archive",
        "latest_session": latest, "age_days": age, "available_sessions": len(dates),
        "recent_session_checks": checks, "eq_digests": digests,
        "daily_feed": {
            "provider": "SandeepMandhan/ekdost-nse-data", "status": status,
            "latest_session": latest, "age_days": age, "live_updates": False,
            "source_type": "daily GitHub-published EOD snapshot",
            "note": "EOD only. No live 1-5 minute feed or external quote API is used.",
        },
        "source_provenance": {
            "repository": "SandeepMandhan/ekdost-nse-data", "commit": source_commit,
            "terms_status": "not_assessed",
            "note": "The provider publishes NSE-format bhavcopy files on GitHub. Raw archive is consumed at its exact commit; no direct NSE/MCP/vendor request is made.",
        },
        "external_requests": False,
    }


def main(argv: list[str]) -> int:
    if len(argv) != 3:
        raise SystemExit("Usage: nse_health.py <output-json> <checked-out-github-market-repo>")
    output, repo = Path(argv[1]), Path(argv[2])
    commit = subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD"], text=True, timeout=10).strip()
    # CI stages only a fully matched pair of public GitHub snapshots. The
    # normal health checks and every downstream builder read the same files.
    proof = None
    if os.environ.get("GITHUB_ACTIONS") == "true":
        from bhavcopy_fallback import supplement
        try:
            proof = supplement(repo, dt.datetime.now(IST), max_gap_sessions=4)
        except (ValueError, OSError, csv.Error, subprocess.SubprocessError) as exc:
            detail = " ".join(str(exc).split())[:220]
            print(f"::warning::Extra close unavailable ({type(exc).__name__}: {detail}). Retaining the primary archive.")
    report = build_report(repo, commit)
    if proof:
        if report["eq_digests"].get(proof["session"]) != proof["sha256"]:
            raise ValueError("Staged bhavcopy digest changed")
        report["latest_bhavcopy"] = proof
        if proof.get("official_refresh"):
            report["source_provenance"]["note"] = (
                "History uses the primary GitHub checkout. The latest close uses the verified "
                "official archive CSV identified in latest_bhavcopy.")
            report["daily_feed"]["provider"] = "NSE official archive CSV"
        else:
            report["source_provenance"]["note"] = (
                "History uses the primary GitHub checkout. The latest close uses the matching "
                "published files identified in latest_bhavcopy. No direct exchange requests.")
            report["daily_feed"]["provider"] = "Two matching GitHub bhavcopies"
        report["external_requests"] = True
    if report["status"] != "available":
        raise ValueError("Published GitHub EOD archive is stale or has incomplete recent-session coverage")
    output.parent.mkdir(parents=True, exist_ok=True)
    tmp = output.with_suffix(output.suffix + ".tmp")
    tmp.write_text(json.dumps(report, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    tmp.replace(output)
    research = output.with_name("research-health.json")
    rtmp = research.with_suffix(research.suffix + ".tmp")
    rtmp.write_text(json.dumps({
        "schema": 1, "status": "not_run", "source": "offline GitHub data only",
        "note": "No external research-data APIs are called by the production workflow."
    }, separators=(",", ":")), encoding="utf-8")
    rtmp.replace(research)
    print("GitHub EOD source health:", report["status"], report["latest_session"],
          "sessions:", report["available_sessions"], "commit:", commit)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
