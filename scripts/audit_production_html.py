#!/usr/bin/env python3
"""Fail the production build if the real sync UI is missing or the shell grows too large."""
from pathlib import Path
import json
import re
import sys

page = Path(sys.argv[1] if len(sys.argv) > 1 else "_site/index.html")
html = page.read_text(encoding="utf-8")
size = page.stat().st_size
print(f"Production HTML size: {size:,} bytes ({size / 1024:.1f} KiB)")
if size > 3_000_000:
    raise SystemExit(f"Production HTML exceeds 3 MB budget: {size:,} bytes")

# The build intentionally ships the application shell as a versioned external
# asset. Audit the browser-visible bundle, not only the HTML document itself.
assets = []
for name in ("upgrade_shell.js", "eod_client.js"):
    asset = page.parent / "scripts" / name
    if asset.is_file():
        assets.append(asset.read_text(encoding="utf-8"))
production_bundle = html + "\\n" + "\\n".join(assets)

required = (
    "button.id='syncEod'",
    "level.id='syncLevel'",
    'id="syncLevelProgress"',
    "mobileDock.id = 'bcMobileSyncDock'",
    'id="bcMobileSyncLevel"',
    'id="bcMobileSyncProgress"',
    "new CustomEvent('bc-sync-level'",
    "remoteSnapshot",
    "window.__t1HasCachedServerEod=()=>!!stored()",
    "setTimeout(start,0)",
    "attemptKey='breakouts-server-radar-next-auto-v1'",
    "Date.now()>=nextAutoAt",
    "Chart histories load individually when opened",
)
missing = [marker for marker in required if marker not in production_bundle]
if missing:
    raise SystemExit("Production sync integration missing: " + ", ".join(missing))

if "One-button EOD sync v3" in html:
    raise SystemExit("Legacy personal-import sync is still present in production HTML")
if '<script type="application/json" id="mcapitalData">{}</script>' not in html:
    raise SystemExit("Large embedded event snapshot was not externalized")
if "let mcFull={q:{},h:{},m:{},p:{},s:{},i:[]};" not in html:
    raise SystemExit("Large embedded market-metrics snapshot was not externalized")
for marker in (
    "mcFilterBox.addEventListener('toggle'",
    "$('fundamentalFilter').addEventListener('change'",
    "window.__t1GetLiveFundamentals=getLiveFundamentals",
    "window.__t1GetLiveEvents=getLiveEvents",
    "Promise.allSettled([loadBusinessStory(),getLiveEvents()])",
):
    if marker not in html:
        raise SystemExit("Company data is not fully lazy-loaded: " + marker)
if 'id="fiiOwnershipData"' in html:
    raise SystemExit("FII ownership history is still embedded in the HTML")

ownership_path = page.parent / "data" / "fii-ownership.json"
if not ownership_path.is_file() or ownership_path.stat().st_size <= 0 or ownership_path.stat().st_size > 20_000_000:
    raise SystemExit("External FII ownership JSON is missing or exceeds the 20 MB data budget")
ownership = json.loads(ownership_path.read_text(encoding="utf-8"))
if ownership.get("schema") != 1 or not isinstance(ownership.get("h"), dict) or not isinstance(ownership.get("m"), dict):
    raise SystemExit("External FII ownership JSON failed schema validation")

print(f"External FII ownership archive: {ownership_path.stat().st_size:,} bytes (lazy-loaded on open)")
for name in ("live-fundamentals.json", "live-events.json", "company-metrics-baseline.json", "quarterly.json", "business-story.json"):
    source = page.parent / "data" / name
    if source.is_file():
        print(f"Deferred {name}: {source.stat().st_size:,} bytes")
print(f"Production shell audit passed: {size:,} bytes ({size / 1024:.1f} KiB); sync controls verified and company datasets deferred.")
