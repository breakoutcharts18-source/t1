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
if size > 2_000_000:
    raise SystemExit(f"Production HTML exceeds 2 MB budget: {size:,} bytes")

required = (
    "button.id='syncEod'",
    "level.id='syncLevel'",
    'id="syncLevelProgress"',
    "new CustomEvent('bc-sync-level'",
    "remoteSnapshot",
    "window.__t1HasCachedServerEod=()=>!!stored()",
    "setTimeout(start,0)",
    "Chart histories load individually when opened",
    "function loadDB(includeRows=true)",
    "const hasCachedServerEod=!!window.__t1HasCachedServerEod?.();await loadDB(!hasCachedServerEod)",
    "window.__bcBuildVersion",
)
missing = [marker for marker in required if marker not in html]
if missing:
    raise SystemExit("Production sync integration missing: " + ", ".join(missing))

shell_path = page.parent / "scripts" / "upgrade_shell.js"
if not shell_path.is_file():
    raise SystemExit("External upgrade shell module is missing")
shell = shell_path.read_text(encoding="utf-8")
shell_required = (
    "mobileDock.id = 'bcMobileSyncDock'",
    'id="bcMobileSyncLevel"',
    'id="bcMobileSyncProgress"',
    "window.addEventListener('bc-sync-level'",
)
missing_shell = [marker for marker in shell_required if marker not in shell]
if missing_shell:
    raise SystemExit("External mobile sync UI missing: " + ", ".join(missing_shell))
if "One-button EOD sync v3" in html:
    raise SystemExit("Legacy personal-import sync is still present in production HTML")
if '<script type="application/json" id="mcapitalData">{}</script>' not in html:
    raise SystemExit("Large embedded event snapshot was not externalized")
if "let mcFull={q:{},h:{},m:{},p:{},s:{},i:[]};" not in html:
    raise SystemExit("Large embedded market-metrics snapshot was not externalized")
if 'id="fiiOwnershipData"' in html:
    raise SystemExit("FII ownership history is still embedded in the HTML")

ownership_path = page.parent / "data" / "fii-ownership.json"
if not ownership_path.is_file() or ownership_path.stat().st_size <= 0 or ownership_path.stat().st_size > 20_000_000:
    raise SystemExit("External FII ownership JSON is missing or exceeds the 20 MB data budget")
ownership = json.loads(ownership_path.read_text(encoding="utf-8"))
if ownership.get("schema") != 1 or not isinstance(ownership.get("h"), dict) or not isinstance(ownership.get("m"), dict):
    raise SystemExit("External FII ownership JSON failed schema validation")

print(f"External FII ownership archive: {ownership_path.stat().st_size:,} bytes (lazy-loaded on open)")
if 'src="./scripts/company_encyclopedia.js"' in html:
    raise SystemExit("Company encyclopedia is eagerly injected; shell should lazy-load it once")

module_tags = re.findall(r'<script defer data-bc-mod="([^"]+)" src="./scripts/([^"?]+)\?v=([a-f0-9]{12})"></script>', html)
build_version = (re.search(r'window.__bcBuildVersion="([a-f0-9]{12})"', html) or [None, None])[1]
if not build_version or any(version != build_version for _, _, version in module_tags):
    raise SystemExit("External app modules do not match the HTML build version")
if len(module_tags) != 25:
    raise SystemExit(f"Expected 25 versioned deferred app modules, found {len(module_tags)}")
module_bytes = 0
for name, filename, version in module_tags:
    asset = page.parent / "scripts" / filename
    if not asset.is_file() or not asset.stat().st_size:
        raise SystemExit(f"Missing external app module: {filename}")
    module_bytes += asset.stat().st_size
if not re.search(r'<script defer src="./fii_flows\.js\?v=[a-f0-9]{12}"></script>', html):
    raise SystemExit("FII flows module must be versioned and deferred")
fii_tag = re.search(r'<script defer src="./fii_flows\.js\?v=([a-f0-9]{12})"></script>', html)
if not fii_tag or fii_tag.group(1) != build_version:
    raise SystemExit("FII flows module does not match the HTML build version")
sw_path = page.parent / "sw.js"
sw = sw_path.read_text(encoding="utf-8")
if "bc-shell-v20" not in sw or "url.searchParams.has('v')" not in sw or "html.matchAll(" not in sw:
    raise SystemExit("Service worker is missing versioned cache-first modules or offline module precaching")
print(f"External app modules: {len(module_tags)} files, {module_bytes:,} bytes; cache-first versioned URLs.")
print(f"Production shell audit passed: {size:,} bytes ({size / 1024:.1f} KiB); server EOD sync + desktop/mobile progress verified.")
