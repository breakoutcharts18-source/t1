"""Synthetic only: verify patch anchors, JS syntax, builder and rejection of bad input."""
import datetime as dt
import json
import pathlib
import re
import subprocess
import tempfile

def run(*args, **kw):
    subprocess.run(args, check=True, **kw)

with tempfile.TemporaryDirectory() as tmp:
    p=pathlib.Path(tmp)
    html=p/'index.html'
    personal=p/'personal.html'
    personal.write_bytes(pathlib.Path('index.html').read_bytes())
    run('python3','scripts/apply_theme.py',str(personal))
    assert 'id="swingDesk"' in personal.read_text() and 'id="journalBtn"' in personal.read_text()
    run('node','scripts/test_swing.cjs')
    run('node','scripts/test_trade_lab.cjs')
    run('node','scripts/test_trade_lab_audit.cjs')
    run('node','scripts/test_edge_bt.cjs')
    run('node','scripts/test_smart_money.cjs')
    run('node','scripts/test_upgrade.cjs')
    run('node','scripts/test_intelligence.cjs')
    run('node','scripts/test_screen.cjs')
    run('node','scripts/test_insights.cjs')
    run('node','scripts/test_daily_radar.cjs')
    run('node','validation/test_entries.cjs')
    run('node','validation/test_edge.cjs')
    run('node','validation/test_performance.cjs',str(personal))
    run('python3','validation/test_sources.py')
    run('python3','scripts/test_radar_sources.py')
    run('python3','scripts/test_concalls.py')
    run('node','scripts/test_studio.cjs',str(personal))
    run('python3','scripts/test_terminal_ui.py',str(personal))
    html.write_bytes(pathlib.Path('index.html').read_bytes())
    run('python3','scripts/apply_eod.py',str(html))
    run('python3','scripts/apply_theme.py',str(html))
    text=html.read_text()
    assert 'api.tejhq.dev/v1/' not in text and 'id="themeToggle"' in text
    for i,m in enumerate(re.finditer(r'<script\\b([^>]*)>(.*?)</script>',text,re.S|re.I)):
        if 'application/json' in m[1] or 'src=' in m[1]: continue
        js=p/f'script{i}.js';js.write_text(m[2])
        run('node','--check',str(js))
    today=dt.datetime.now(dt.timezone(dt.timedelta(hours=5,minutes=30))).date()
    days=[]
    while len(days)<300:
        if today.weekday()<5: days.append(today.isoformat())
        today-=dt.timedelta(days=1)
    days.reverse()
    data={'format':'breakouts-eod-v1','source':'SYNTHETIC TEST ONLY','adjusted':True,
          'provenance':{'latest_session':days[-1],'official_refresh':False,'official_url':None,
                        'history_source':'Synthetic test fixture','history_sessions':300,
                        'symbols_with_274_sessions':1},
          'data':{'TEST':[[d,100+i,102+i,99+i,101+i,500000] for i,d in enumerate(days)]}}
    inp=p/'input.json';inp.write_text(json.dumps(data))
    import os
    env=dict(os.environ,EOD_MIN_SYMBOLS='1')
    run('node','scripts/build_eod.mjs','index.html',str(inp),str(p/'eod'),env=env)
    radar=json.loads((p/'eod/radar.json').read_text())
    assert radar['metrics'][0]['swing']['hist'][0][0]==days[-1]
    assert radar['count']==1 and radar['latest']==days[-1] and radar['metrics'][0]['s200']>0
    assert json.loads((p/'eod'/radar['version']/'charts/TEST.json').read_text())==data['data']['TEST']
    data['data']['TEST'][-1][2]=1
    inp.write_text(json.dumps(data))
    assert subprocess.run(['node','scripts/build_eod.mjs','index.html',str(inp),str(p/'bad')],env=env,capture_output=True).returncode!=0
    run('node','scripts/test_browser_sync.cjs')
    run('node','scripts/test_yahoo_quotes.cjs')
print('Synthetic patch and EOD builder checks passed')
