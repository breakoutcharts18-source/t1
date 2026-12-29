"""Install the multi-suite upgrade modules, design system, and PWA shell."""
from pathlib import Path
import os
import shutil

ASSETS_JS = [
    'upgrade_core.js',
    'swing_board.js',
    'swing_board_view.js',
    'regime_engine.js',
    'market_lab_data.js',
    'groups_engine.js',
    'swing_lab_engine.js',
    'research_note.js',
    'intelligence_engine.js',
    'today_desk.js',
    'sector_rotation.js',
    'groups_suite.js',
    'scan_engine.js',
    'swing_lab_view.js',
    'smart_tape_view.js',
    'brokers_view.js',
    'compare_desk.js',
    'portfolio_desk.js',
    'flows_desk.js',
    'red_flags.js',
    'apex_fundamentals.js',
    'catalysts_store.js',
    'research_hub.js',
    'alerts_briefing.js',
    'three_bo_view.js',
    'alpha_view.js',
    'smart_money.js',
    'research_deck.js',
    'chart_snapshot.js',
    'smart_radar.js',
    'genesis_2x.js',
    'intel_desks.js',
    'upgrade_shell.js',
    'live_overlay.js',
    'pwa.js',
]

def install(html, asset_dir=None):
    if 'id="bcUpgradeCss"' in html:
        return html
    folder = Path(__file__).parent
    css = (folder / 'upgrade.css').read_text(encoding='utf-8')
    if '</head>' not in html or '</body></html>' not in html:
        raise ValueError('Upgrade patch anchors missing (</head> or </body></html>)')
    fonts = (
        '<link rel="preconnect" href="https://fonts.googleapis.com">'
        '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>'
        '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap">'
    )
    version = os.environ.get("GITHUB_SHA", "dev")[:12]
    build_tag = f'<script>window.__bcBuildVersion="{version}";</script>' if asset_dir is not None else ''
    html = html.replace('</head>', f'{build_tag}{fonts}<style id="bcUpgradeCss">{css}</style></head>', 1)
    mc_anchor = "const mcURL='https://mcapital.in/tools/financial-market-data-downloader', mcDate='2026-12-13';"
    if html.count(mc_anchor) == 1:
        html = html.replace(mc_anchor, mc_anchor + 'window.__bcMc={mc:mcFull,date:mcDate};', 1)
    if asset_dir is None:
        scripts = ''.join(
            f'<script data-bc-mod="{name}">{chr(10)}{(folder / name).read_text(encoding="utf-8")}{chr(10)}</script>'
            for name in ASSETS_JS
        )
    else:
        output = Path(asset_dir)
        output.mkdir(parents=True, exist_ok=True)
        for name in ASSETS_JS:
            shutil.copyfile(folder / name, output / name)
        scripts = ''.join(
            f'<script defer data-bc-mod="{name}" src="./scripts/{name}?v={version}"></script>'
            for name in ASSETS_JS
        )
    html = html.replace('</body></html>', scripts + '</body></html>', 1)
    return html
