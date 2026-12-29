#!/usr/bin/env python3
"""Publish a provenance-only freshness manifest for Stock Screener's India release.

This intentionally records release metadata without mirroring provider-derived
market prices into T1. The upstream software license does not by itself establish
redistribution rights for the underlying market-data bundle.
"""
from __future__ import annotations

import argparse
import json
import re
from datetime import datetime, timezone
from pathlib import Path

SCHEMA = "t1-stock-screener-upstream-v1"
REPOSITORY = "xang1234/stock-screener"
RELEASE_TAG = "daily-price-data"
ASSET_RE = re.compile(r"^daily-price-in-([0-9]{8})[.]json[.]gz$")


def build_manifest(release: dict, *, checked_at: str | None = None) -> dict:
    if release.get("tag_name") != RELEASE_TAG:
        raise ValueError("Unexpected Stock Screener release tag")
    assets = release.get("assets")
    if not isinstance(assets, list):
        raise ValueError("Release assets are missing or invalid")

    matches = []
    for asset in assets:
        name = str(asset.get("name") or "")
        match = ASSET_RE.fullmatch(name)
        if match:
            digest = str(asset.get("digest") or "")
            if not re.fullmatch(r"sha256:[0-9a-f]{64}", digest):
                raise ValueError(f"Missing or invalid SHA-256 for {name}")
            as_of_date = f"{match.group(1)[:4]}-{match.group(1)[4:6]}-{match.group(1)[6:]}"
            try:
                from datetime import date as _date
                _date.fromisoformat(as_of_date)
            except ValueError as exc:
                raise ValueError(f"Invalid calendar date in asset filename: {name}") from exc
            matches.append({
                "as_of_date": as_of_date,
                "name": name,
                "size_bytes": int(asset.get("size") or 0),
                "sha256": digest.removeprefix("sha256:"),
                "download_url": asset.get("browser_download_url"),
                "asset_updated_at": asset.get("updated_at"),
            })
    if not matches:
        raise ValueError("No India daily-price bundle found in upstream release")

    latest = max(matches, key=lambda item: item["as_of_date"])
    return {
        "schema": SCHEMA,
        "source": {
            "repository": REPOSITORY,
            "release_tag": RELEASE_TAG,
            "release_url": release.get("html_url"),
            "release_updated_at": release.get("updated_at"),
            "checked_at_utc": checked_at or datetime.now(timezone.utc).isoformat(),
        },
        "india_daily_price": {
            **latest,
            "older_bundle_count": len(matches) - 1,
            "availability": "published_upstream",
            "imported_into_t1": False,
            "reason_not_imported": (
                "Provider-derived market data redistribution and adjustment rights "
                "have not been established. T1 canonical EOD remains NSE-backed."
            ),
        },
        "data_boundary": {
            "company_reference": "Imported separately into company-master.json by the daily Pages build.",
            "daily_ohlcv": "Not copied or merged; T1's validated NSE EOD pipeline remains authoritative.",
            "fundamentals_shareholding_filings_concalls": "Not replaced by this upstream release.",
        },
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True, help="GitHub release API JSON")
    parser.add_argument("--output", required=True, help="Output manifest JSON")
    args = parser.parse_args()
    release = json.loads(Path(args.input).read_text(encoding="utf-8"))
    payload = build_manifest(release)
    target = Path(args.output)
    target.parent.mkdir(parents=True, exist_ok=True)
    temp = target.with_suffix(target.suffix + ".tmp")
    temp.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    temp.replace(target)
    print("Stock Screener India bundle:", payload["india_daily_price"]["as_of_date"],
          payload["india_daily_price"]["name"])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
