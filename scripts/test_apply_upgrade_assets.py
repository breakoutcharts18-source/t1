#!/usr/bin/env python3
"""Verify the production upgrade installer emits ordered, versioned external assets."""
from pathlib import Path
import os
import sys
import tempfile

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "scripts"))
import apply_upgrade

os.environ["GITHUB_SHA"] = "abcdef0123456789"
source = "<!doctype html><html><head></head><body></body></html>"
with tempfile.TemporaryDirectory() as temp:
    assets = Path(temp) / "scripts"
    html = apply_upgrade.install(source, asset_dir=assets)
    assert 'window.__bcBuildVersion="abcdef012345";' in html
    assert '<script defer data-bc-mod="upgrade_core.js" src="./scripts/upgrade_core.js?v=abcdef012345"></script>' in html
    assert '<script defer data-bc-mod="upgrade_shell.js" src="./scripts/upgrade_shell.js?v=abcdef012345"></script>' in html
    assert 'data-bc-mod="upgrade_core.js">' not in html
    for name in apply_upgrade.ASSETS_JS:
        assert (assets / name).is_file(), f"Missing copied asset: {name}"
    assert html.index('data-bc-mod="upgrade_core.js"') < html.index('data-bc-mod="upgrade_shell.js"')
print("Production installer: versioned deferred assets and execution order verified.")
