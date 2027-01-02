"""Synthetic only: verify core modules, modular bundles, JS syntax, EOD builder and rejection of bad input."""
import datetime as dt
import json
import os
import pathlib
import subprocess
import sys
import tempfile


def run(*args, **kw):
    subprocess.run(args, check=True, **kw)


with tempfile.TemporaryDirectory() as tmp:
    p = pathlib.Path(tmp)
    eod_site = p / "site-eod"
    personal_site = p / "site-personal"

    # 1. Build both production EOD and local personal bundles and check syntax
    run("node", "scripts/build_app.mjs", str(eod_site), "--mode", "eod")
    run("node", "scripts/build_app.mjs", str(personal_site), "--mode", "personal")

    eod_html = (eod_site / "index.html").read_text(encoding="utf-8")
    assert "api.tejhq.dev/v1/" not in eod_html
    assert 'id="themeToggle"' in eod_html
    assert len(eod_html.encode("utf-8")) < 100_000, f"Bloated EOD index.html: {len(eod_html)} bytes"

    for asset in (eod_site / "assets").glob("*.js"):
        run("node", "--check", str(asset))
    for asset in (personal_site / "assets").glob("*.js"):
        run("node", "--check", str(asset))

    # 2. Run modular unit test suite
    run("node", "scripts/test_swing.cjs")
    run("node", "scripts/test_trade_lab.cjs")
    run("node", "scripts/test_trade_lab_audit.cjs")
    run("node", "scripts/test_edge_bt.cjs")
    run("node", "scripts/test_smart_money.cjs")
    run("node", "scripts/test_upgrade.cjs")
    run("node", "scripts/test_terminal_polish.cjs")
    run("node", "scripts/test_minimal_ui.cjs")
    run("node", "scripts/test_intelligence.cjs")
    run("node", "scripts/test_screen.cjs")
    run("node", "scripts/test_insights.cjs")
    run("node", "scripts/test_daily_radar.cjs")
    run("node", "validation/test_entries.cjs")
    run("node", "validation/test_edge.cjs")
    run("node", "validation/test_performance.cjs")
    run(sys.executable, "validation/test_sources.py")
    run(sys.executable, "scripts/test_radar_sources.py")
    run(sys.executable, "scripts/test_concalls.py")
    run("node", "scripts/test_studio.cjs", str(next((personal_site / "assets").glob("app-core.*.js"))))
    run(sys.executable, "scripts/test_terminal_ui.py", str(personal_site))

    # 3. Synthetic EOD snapshot build + sanity checks
    today = dt.datetime.now(dt.timezone(dt.timedelta(hours=5, minutes=30))).date()
    days = []
    while len(days) < 300:
        if today.weekday() < 5:
            days.append(today.isoformat())
        today -= dt.timedelta(days=1)
    days.reverse()
    data = {
        "format": "breakouts-eod-v1",
        "source": "SYNTHETIC TEST ONLY",
        "adjusted": True,
        "provenance": {
            "latest_session": days[-1],
            "official_refresh": False,
            "official_url": None,
            "history_source": "Synthetic test fixture",
            "history_sessions": 300,
            "symbols_with_274_sessions": 1,
        },
        "data": {"TEST": [[d, 100 + i, 102 + i, 99 + i, 101 + i, 500000] for i, d in enumerate(days)]},
    }
    inp = p / "input.json"
    inp.write_text(json.dumps(data), encoding="utf-8")
    env = dict(os.environ, EOD_MIN_SYMBOLS="1")
    run("node", "scripts/build_eod.mjs", "index.html", str(inp), str(p / "eod"), env=env)
    radar = json.loads((p / "eod/radar.json").read_text(encoding="utf-8"))
    assert radar["metrics"][0]["swing"]["hist"][0][0] == days[-1]
    assert radar["count"] == 1 and radar["latest"] == days[-1] and radar["metrics"][0]["s200"] > 0
    assert json.loads((p / "eod" / radar["version"] / "charts/TEST.json").read_text(encoding="utf-8")) == data["data"]["TEST"]
    data["data"]["TEST"][-1][2] = 1
    inp.write_text(json.dumps(data), encoding="utf-8")
    assert subprocess.run(["node", "scripts/build_eod.mjs", "index.html", str(inp), str(p / "bad")], env=env, capture_output=True).returncode != 0

    run("node", "scripts/test_browser_sync.cjs")
    run("node", "scripts/test_yahoo_quotes.cjs")

print("Modular build, syntax, unit, and EOD builder checks passed")
