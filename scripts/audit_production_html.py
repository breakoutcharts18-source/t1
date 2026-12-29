"""Audit built production HTML and assets before Pages upload.

Enforces that `index.html` remains a lean app shell (< 100 KB), loads versioned
hashed assets (`assets/app.<hash>.css`, `assets/app-core.<hash>.js`, and lazy
route chunks `window.__BC_CHUNKS`), embeds ZERO multi-megabyte data blobs, and
serves external JSON datasets (`company-metrics-baseline.json`, `fii-ownership.json`,
`live-fundamentals.json`, `live-events.json`, `quarterly.json`, `business-story.json`)
cleanly.
"""
import json
from pathlib import Path
import re
import sys

page = Path(sys.argv[1] if len(sys.argv) > 1 else "_site/index.html")
site = page.parent
html = page.read_text(encoding="utf-8")

# 1. Size & clean architecture budgets (fail if inline monolith or blobs return)
html_bytes = len(html.encode("utf-8"))
assert html_bytes < 100_000, f"index.html shell bloated ({html_bytes} bytes >= 100 KB); inline data blobs prohibited"
for forbidden in (
    "const mcapitalData=",
    "const mcFull=",
    "let mcapitalData=",
    "const fiiOwnershipData=",
    "api.tejhq.dev/v1/",
):
    assert forbidden not in html, f"Forbidden inline token in index.html: {forbidden}"

# 2. Hashed CSS and Core JS assets + chunk manifest + SW registration
css_match = re.search(r'<link[^>]+href="(\./assets/app\.[a-f0-9]+\.css)"', html)
core_match = re.search(r'<script[^>]+src="(\./assets/app-core\.[a-f0-9]+\.js)"', html)
assert css_match, "Built index.html must link hashed ./assets/app.<hash>.css"
assert core_match, "Built index.html must load hashed ./assets/app-core.<hash>.js"
assert (site / css_match.group(1).lstrip("./")).is_file(), f"Missing CSS asset: {css_match.group(1)}"
core_path = site / core_match.group(1).lstrip("./")
assert core_path.is_file(), f"Missing Core JS asset: {core_match.group(1)}"
core_js = core_path.read_text(encoding="utf-8")

chunks_match = re.search(r"window\.__BC_CHUNKS\s*=\s*(\{[^}]+\})", html)
assert chunks_match, "Built index.html must define window.__BC_CHUNKS manifest"
chunks = json.loads(chunks_match.group(1))
for expected_chunk in ("chart", "discovery", "markets", "research", "quant"):
    assert expected_chunk in chunks, f"Missing lazy chunk in manifest: {expected_chunk}"
    chunk_file = site / chunks[expected_chunk].lstrip("./")
    assert chunk_file.is_file(), f"Missing built chunk file: {chunks[expected_chunk]}"

assert "window.__BC_DISABLE_YAHOO_QUOTES=true" in html, "Built EOD HTML must disable live Yahoo quotes"
assert 'id="bcAppShell"' in html and 'id="hubView"' in html and 'id="scanView"' in html, "Unified grid shell containers missing"
assert "var mcFull = { q: {}, h: {}, m: {}, p: {}, s: {}, i: [] };" in core_js, "Expected clean baseline state inside app-core"
assert "company-metrics-baseline.json" in core_js, "Expected external baseline loader inside app-core"
assert "api.tejhq.dev/v1/" not in core_js, "Production EOD app-core must never reference personal TejHQ endpoint"

# 3. Verify FII flows script / chunk references external JSON and embeds zero full archive
markets_js = (site / chunks["markets"].lstrip("./")).read_text(encoding="utf-8")
assert "./data/fii-ownership.json" in markets_js, "Markets chunk must load external ./data/fii-ownership.json"
assert "const fiiOwnershipData=" not in markets_js, "Markets chunk must not embed full FII archive"

# 4. External JSON integrity checks
fii_path = site / "data" / "fii-ownership.json"
if fii_path.is_file():
    fii = json.loads(fii_path.read_text(encoding="utf-8"))
    assert fii.get("schema") == 1 and isinstance(fii.get("h"), dict) and len(fii["h"]) >= 1000, f"Invalid {fii_path}"

for name in ("live-fundamentals.json", "live-events.json", "company-metrics-baseline.json", "company-events-baseline.json"):
    path = site / "data" / name
    assert path.is_file(), f"Missing external data file: {path}"
    payload = json.loads(path.read_text(encoding="utf-8"))
    assert payload, f"Empty JSON file: {path}"
    if name == "company-metrics-baseline.json":
        companies = (payload.get("mc") or payload).get("m") or {}
        assert len(companies) >= 3000, f"Unexpected company-metrics-baseline.json company count: {len(companies)}"

for name in ("quarterly.json", "business-story.json"):
    path = site / "data" / name
    if path.is_file():
        print(f"Deferred {name}: {path.stat().st_size:,} bytes")

sw_path = site / "sw.js"
assert sw_path.is_file(), "Missing built sw.js"
sw_text = sw_path.read_text(encoding="utf-8")
assert "__BC_CACHE_VERSION__" not in sw_text and "__BC_PRECACHE_LIST__" not in sw_text, "Unexpanded template placeholders in sw.js"
assert css_match.group(1) in sw_text and core_match.group(1) in sw_text, "Built sw.js must precache current hashed assets"

print(f"Production HTML & assets audit passed: index={html_bytes}B, css={css_match.group(1)}, core={core_match.group(1)}, chunks={list(chunks.keys())}")
