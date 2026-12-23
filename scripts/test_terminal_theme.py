"""Static integration checks for the new T1 terminal theme and navigation shell."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import apply_upgrade  # noqa: E402

source = "<!doctype html><html><head></head><body><header></header></body></html>"
built = apply_upgrade.install(source)
assert 'id="bcUpgradeCss"' in built
assert 'id="t1TerminalCss"' in built
assert 'data-bc-mod="market_pulse.js"' in built
assert 'data-bc-mod="chart_terminal.js"' in built
assert 't1ChartStats' in built and 't1RightResize' in built
assert 'Market Pulse · Evidence-led' in built
assert built.count('id="t1TerminalCss"') == 1
assert 'id="t1TerminalShell"' not in built
assert 'Indian Equity Terminal' in built and 'breakouts-theme' in built
assert 'hasExistingThemeController' in built
assert "document.body.classList.add('desk')" in built
assert 'header.after(ctxBar)' in built
assert 'function showRouteEmpty(route)' in built and 'function showRouteError(route, err)' in built
assert 'aria-busy' in built and 'Loading workspace' in built
assert 'could not render' in built
assert 'data-bc-mod="upgrade_shell.js"' in built
for label in ("Market", "Charts", "Fundamentals", "Screener", "Groups"):
    assert f"<span>{label}</span>" in built, f"Missing primary tab: {label}"
for route in ('data-hub="today"', 'data-hub="scan"', 'data-hub="hub"', 'data-hub="radar"', 'data-hub="groups"'):
    assert route in built, f"Missing route binding: {route}"
for feature in ("bcMoreJournal", "bcMoreEdgeLab", "datahealth", "utilityMenu", "importBtn", "sectorBtn"):
    assert feature in built, f"Settings lost feature: {feature}"
for token in ("#0B0E14", "#F7F8FA", "#131823", "#FFFFFF", "#222938", "#E3E7EE", "#6C8CFF", "#3D5AFE", "#2EBD85", "#14875A", "#F6465D", "#D32F45", "#F0A23B", "#A86200"):
    assert token in built, f"Missing design token: {token}"
assert "max-width:760px" in built and "max-width:1150px" in built
assert 'Inter' in built and 'font-variant-numeric:tabular-nums' in built
assert 'header.append(bar)' in built
assert 'header.after(bar)' not in built
assert 'ctxBar.style.top = top + \'px\'' in built
assert apply_upgrade.install(built) == built, "Installer is not idempotent"
print("T1 terminal theme integration checks passed.")
