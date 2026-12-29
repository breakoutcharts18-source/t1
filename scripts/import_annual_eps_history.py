#!/usr/bin/env python3
"""Import point-in-time annual EPS growth from the CC BY 4.0 PhdSatyam dataset."""
from __future__ import annotations
import argparse, datetime as dt, hashlib, json, math, re
from pathlib import Path

SOURCE_REPO = "PhdSatyam/Phddata"
SOURCE_COMMIT = "51a6909436220536e7aedf91bcf1d3624b80776c"
SYMBOL_RE = re.compile(r"^[A-Z0-9][A-Z0-9&_.-]{0,39}$")


def finite(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value))


def fy_for_date(value: str) -> int:
    day = dt.date.fromisoformat(value)
    return day.year if day.month >= 4 else day.year - 1


def extract_record(path: Path, commit: str, as_of_fy: int):
    data = json.loads(path.read_text(encoding="utf-8"))
    symbol = str(data.get("s") or path.stem).strip().upper()
    if symbol != path.stem.upper() or not SYMBOL_RE.fullmatch(symbol):
        raise ValueError(f"symbol/file mismatch: {path.name}")
    years = data.get("years")
    bases = data.get("b")
    if not isinstance(years, list) or not isinstance(bases, dict):
        raise ValueError(f"missing years or basis data: {symbol}")
    if any(not isinstance(y, int) or isinstance(y, bool) for y in years) or years != sorted(set(years)):
        raise ValueError(f"invalid annual year axis: {symbol}")
    selected = None
    for basis in ("consolidated", "standalone"):
        block = bases.get(basis)
        key = block.get("k") if isinstance(block, dict) else None
        eps = key.get("eps") if isinstance(key, dict) else None
        if not isinstance(eps, list) or len(eps) != len(years):
            continue
        flagged = {y for y in (block.get("o") or []) if isinstance(y, int) and not isinstance(y, bool) and y <= as_of_fy}
        by_year = {year: value for year, value in zip(years, eps)
                   if year <= as_of_fy and year not in flagged and finite(value)}
        pairs = [year for year in by_year if year - 1 in by_year]
        if pairs:
            current_year = max(pairs)
            selected = (basis, current_year, by_year[current_year], by_year[current_year - 1], len(flagged))
            break
    if not selected:
        return None
    basis, current_year, current_eps, prior_eps, flagged_count = selected
    growth = ((current_eps / prior_eps) - 1) * 100 if prior_eps > 0 else None
    return {"symbol": symbol, "basis": basis, "year": current_year,
            "priorYear": current_year - 1, "eps": round(float(current_eps), 4),
            "priorEps": round(float(prior_eps), 4),
            "growthPct": round(growth, 4) if growth is not None and math.isfinite(growth) else None,
            "flaggedYearsInBasis": flagged_count,
            "sourceUrl": f"https://github.com/{SOURCE_REPO}/blob/{commit}/data/f/{symbol}.json"}


def build(directory: Path, commit: str, as_of_date: str) -> dict:
    if commit != SOURCE_COMMIT:
        raise ValueError("annual EPS source commit must match the reviewed, pinned revision")
    dt.date.fromisoformat(as_of_date)
    as_of_fy = fy_for_date(as_of_date)
    files = sorted(directory.glob("*.json"))
    if len(files) < 1000:
        raise ValueError(f"annual EPS source unexpectedly small: {len(files)} company files")
    records = {}
    errors = []
    basis_counts = {"consolidated": 0, "standalone": 0}
    flagged_total = 0
    for path in files:
        try:
            record = extract_record(path, commit, as_of_fy)
            if record:
                records[record["symbol"]] = record
                basis_counts[record["basis"]] += 1
                flagged_total += record["flaggedYearsInBasis"]
        except (OSError, ValueError, TypeError, json.JSONDecodeError) as exc:
            errors.append({"file": path.name, "error": type(exc).__name__})
    if len(errors) > max(5, len(files) // 100):
        raise ValueError(f"too many malformed annual EPS files: {len(errors)}/{len(files)}")
    if len(records) < 500:
        raise ValueError(f"annual EPS pair coverage unexpectedly small: {len(records)}")
    return {
        "schema": "t1-annual-eps-history-v1", "market": "IN", "asOfDate": as_of_date,
        "asOfFinancialYear": as_of_fy, "count": len(records), "sourceFiles": len(files),
        "parseErrors": len(errors), "basisCounts": basis_counts,
        "source": {"provider": SOURCE_REPO, "commit": commit, "license": "CC BY 4.0",
                   "licenseUrl": "https://creativecommons.org/licenses/by/4.0/",
                   "attribution": "PhdSatyam/Phddata — NSE annual report data",
                   "readmeUrl": f"https://github.com/{SOURCE_REPO}/blob/{commit}/README.md",
                   "qualityUrl": f"https://github.com/{SOURCE_REPO}/blob/{commit}/about.html",
                   "dataCaveat": "Annual report values are extracted, not audited. The provider reports about 7% of company-years flagged; flagged EPS years are excluded. Values that pass plausibility checks can still be wrong. EPS is as printed; verify material decisions against issuer filings.",
                   "flaggedYearsExcluded": flagged_total},
        "records": dict(sorted(records.items())),
        "errors": errors[:20]
    }


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--directory",type=Path,required=True)
    p.add_argument("--commit",required=True)
    p.add_argument("--as-of-date",required=True)
    p.add_argument("--output",type=Path,required=True)
    a=p.parse_args()
    result=build(a.directory,a.commit,a.as_of_date)
    a.output.parent.mkdir(parents=True,exist_ok=True)
    tmp=a.output.with_suffix(a.output.suffix+".tmp")
    tmp.write_text(json.dumps(result,ensure_ascii=False,separators=(",",":")),encoding="utf-8")
    tmp.replace(a.output)
    print("Imported CC BY annual EPS:",json.dumps({"asOfDate":result["asOfDate"],"symbols":result["count"],"sourceFiles":result["sourceFiles"],"parseErrors":result["parseErrors"],"basisCounts":result["basisCounts"]}))

if __name__=="__main__":
    main()
