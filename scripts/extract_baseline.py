#!/usr/bin/env python3
"""Extract embedded mcFull and mcapitalData JSON from the legacy v1 HTML into standalone JSON files.

Keeps the main terminal fast by avoiding an ~8 MB HTML download/regex parse in the browser.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

MC_DATE_RE = re.compile(r"mcDate='(\d{4}-\d{2}-\d{2})'")
MC_FULL_MARKER = "const mcFull="
CAP_TAG = '<script type="application/json" id="mcapitalData">'


def extract(html: str) -> tuple[dict, dict]:
    dt_match = MC_DATE_RE.search(html)
    mc_date = dt_match.group(1) if dt_match else ""

    mc_idx = html.find(MC_FULL_MARKER)
    if mc_idx < 0:
        raise ValueError("Missing 'const mcFull=' marker in legacy HTML")
    start = mc_idx + len(MC_FULL_MARKER)
    end = html.find("};", start)
    if end <= start:
        raise ValueError("Unterminated mcFull JSON object in legacy HTML")
    mc_full = json.loads(html[start : end + 1])
    if not isinstance(mc_full, dict):
        raise ValueError("mcFull must be a JSON object")

    cap_idx = html.find(CAP_TAG)
    announcements: dict = {}
    if cap_idx >= 0:
        c_start = cap_idx + len(CAP_TAG)
        c_end = html.find("</script>", c_start)
        if c_end <= c_start:
            raise ValueError("Unterminated mcapitalData script tag in legacy HTML")
        parsed = json.loads(html[c_start:c_end])
        if not isinstance(parsed, dict):
            raise ValueError("mcapitalData must be a JSON object")
        announcements = parsed

    mc_payload = {
        "schema": "t1-mcfull-baseline-v1",
        "mcDate": mc_date,
        "mcFull": mc_full,
    }
    cap_payload = {
        "schema": "t1-mcapital-baseline-v1",
        "mcDate": mc_date,
        "announcements": announcements,
    }
    return mc_payload, cap_payload


def _write_atomic(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    tmp.replace(path)


def main(argv: list[str]) -> int:
    if len(argv) != 3:
        print("Usage: extract_baseline.py <legacy_html> <out_data_dir>", file=sys.stderr)
        return 2
    src = Path(argv[1])
    out_dir = Path(argv[2])
    mc_payload, cap_payload = extract(src.read_text(encoding="utf-8"))
    mc_path = out_dir / "mcfull-baseline.json"
    cap_path = out_dir / "mcapital-baseline.json"
    _write_atomic(mc_path, mc_payload)
    _write_atomic(cap_path, cap_payload)
    print(
        f"Extracted baseline JSON ({mc_payload['mcDate'] or 'undated'}): "
        f"{mc_path.stat().st_size} bytes mcfull, {cap_path.stat().st_size} bytes mcapital"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
