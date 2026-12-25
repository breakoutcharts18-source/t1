#!/usr/bin/env python3
"""Exercise the exact production EOD patch against the source terminal."""
from pathlib import Path
import runpy
import shutil
import sys
import tempfile

root = Path(__file__).resolve().parents[1]
source = root / "index.html"
with tempfile.TemporaryDirectory() as temp:
    target = Path(temp) / "index.html"
    shutil.copyfile(source, target)
    previous = sys.argv[:]
    try:
        sys.argv = [str(root / "scripts" / "apply_eod.py"), str(target)]
        runpy.run_path(str(root / "scripts" / "apply_eod.py"), run_name="__main__")
    finally:
        sys.argv = previous
    html = target.read_text(encoding="utf-8")
    assert "function loadDB(includeRows=true)" in html
    assert "await loadDB(false);storageReady=true" in html
    assert "breakouts-server-radar-v1" in html
    assert "function remoteMetrics()" in html
    assert "function remoteChart(sym)" in html
    assert "One-button EOD sync v3" not in html
    assert "eod-personal-consent-v2" not in html
    assert "Previously validated data is retained" in html
    assert "await loadDB();backupHandler();" in html
print("Production EOD patch: lazy local history, server sync and backup fallback verified.")
