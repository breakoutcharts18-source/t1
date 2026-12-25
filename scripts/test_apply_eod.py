#!/usr/bin/env python3
"""Exercise the production EOD patch and prove cached-server startup skips bulk IndexedDB reads."""
from pathlib import Path
import runpy
import shutil
import sys
import tempfile

root = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as temp:
    target = Path(temp) / "index.html"
    shutil.copyfile(root / "index.html", target)
    previous = sys.argv[:]
    try:
        sys.argv = [str(root / "scripts" / "apply_eod.py"), str(target)]
        runpy.run_path(str(root / "scripts" / "apply_eod.py"), run_name="__main__")
    finally:
        sys.argv = previous
    html = target.read_text(encoding="utf-8")
    assert "function loadDB(includeRows=true)" in html
    assert "const hasCachedServerEod=!!window.__t1HasCachedServerEod?.();await loadDB(!hasCachedServerEod)" in html
    assert "if(Object.keys(actual).length&&!hasCachedServerEod)setMode('actual')" in html
    assert "breakouts-server-radar-v1" in html
    assert "function remoteMetrics()" in html
    assert "function remoteChart(sym)" in html
    assert "await loadDB();backupHandler();" in html
    assert "One-button EOD sync v3" not in html
print("Production EOD patch: cached server startup skips bulk local-history hydration; explicit backup still loads it.")
