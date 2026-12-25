#!/usr/bin/env python3
"""Fail the production build if the real sync UI is missing or the shell grows too large."""
from pathlib import Path
import sys

page = Path(sys.argv[1] if len(sys.argv) > 1 else "_site/index.html")
html = page.read_text(encoding="utf-8")
size = page.stat().st_size
print(f"Production HTML size: {size:,} bytes ({size / 1024:.1f} KiB)")
if size > 3_000_000:
    raise SystemExit(f"Production HTML exceeds 3 MB budget: {size:,} bytes")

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
    "Chart histories load individually when opened",
)
missing = [marker for marker in required if marker not in html]
if missing:
    raise SystemExit("Production sync integration missing: " + ", ".join(missing))

if "One-button EOD sync v3" in html:
    raise SystemExit("Legacy personal-import sync is still present in production HTML")
if '<script type="application/json" id="mcapitalData">{}</script>' not in html:
    raise SystemExit("Large embedded event snapshot was not externalized")
if "let mcFull={q:{},h:{},m:{},p:{},s:{},i:[]};" not in html:
    raise SystemExit("Large embedded market-metrics snapshot was not externalized")

print(f"Production shell audit passed: {size:,} bytes ({size / 1024:.1f} KiB); server EOD sync + desktop/mobile progress verified.")
