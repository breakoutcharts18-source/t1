"""Install the multi-suite upgrade modules, design system, and PWA shell."""
from pathlib import Path

ASSETS_JS = [
    'upgrade_core.js',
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
    'research_hub.js',
    'alerts_briefing.js',
    'alpha_view.js',
    'smart_money.js',
    'smart_radar.js',
    'genesis_2x.js',
    'intel_desks.js',
    'upgrade_shell.js',
    'pwa.js',
]

def install(html):
    if 'id="bcUpgradeCss"' in html and 'id="t1TerminalCss"' in html and 'id="t1TerminalShell"' in html:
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
    html = html.replace('</head>', f'{fonts}<style id="bcUpgradeCss">{css}</style></head>', 1)
    app = folder.parent / 'app'
    terminal_css = (app / 'theme.css').read_text(encoding='utf-8')
    if 'id="t1TerminalCss"' not in html:
        html = html.replace('</head>', f'<style id="t1TerminalCss">{terminal_css}</style></head>', 1)
    mc_anchor = "const mcURL='https://mcapital.in/tools/financial-market-data-downloader', mcDate='2026-12-13';"
    if html.count(mc_anchor) == 1:
        html = html.replace(mc_anchor, mc_anchor + 'window.__bcMc={mc:mcFull,date:mcDate};', 1)
    scripts = ''.join(
        f'<script data-bc-mod="{name}">\n{(folder / name).read_text(encoding="utf-8")}\n</script>'
        for name in ASSETS_JS
    )
    terminal_js = (app / 'shell.js').read_text(encoding='utf-8')
    terminal = '' if 'id="t1TerminalShell"' in html else f'<script id="t1TerminalShell">\\n{terminal_js}\\n</script>'
    html = html.replace('</body></html>', scripts + terminal + '</body></html>', 1)
    return html
