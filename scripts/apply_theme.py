"""Apply the optional terminal theme to the published HTML without rewriting source data."""
import re
import json
import sys
from pathlib import Path

p = Path(sys.argv[1])
s = p.read_text(encoding="utf-8")
if 'id="themeToggle"' in s:
    sys.exit(0)
head, sep, body = s.partition("</head>")
assert sep and '<button id="sectorBtn">' in body and 'function drawNow()' in body
palette = {
    "white":"#151b20", "#fff":"#151b20", "#f1f5f3":"#202b32",
    "#f0f3f2":"#202b32", "#eef5f1":"#20352f", "#ffffffdf":"#151b20e8",
    "#fbfcfb":"#11171c", "#f8f5ec":"#382e1e", "#fff1d8":"#382e1e",
    "#f6f8f7":"#20292f", "#f0f4f1":"#202b32", "#edf4ef":"#20352f",
    "#eaf3ed":"#20352f", "#fff6e4":"#382e1e", "#f6f8f6":"#20292f",
    "#faf7ef":"#382e1e", "#f4f6f4":"#20292f", "#f2f5f3":"#20292f",
    "#e0e6e2":"#34434b", "#c5e0d2":"#36574b", "#dcebe0":"#36574b",
    "#f4e5ca":"#5c482a", "#52625a":"#a8b8bf", "#8d5a12":"#efbd70",
    "#795d28":"#efbd70", "#785d2c":"#efbd70", "#765b24":"#efbd70",
    "#976523":"#efbd70", "#167858":"#69d8ae", "#a16818":"#efbd70",
    "#b24e4e":"#f38f91", "#b44c4c":"#f38f91"
}
variables = {}
def convert(m):
    prop, value = m.groups()
    if value not in palette or (prop == "color" and value == "white"):
        return m.group(0)
    key = "--theme-" + value.lstrip("#")
    variables[key] = palette[value]
    return f"{prop}:var({key},{value})"
head = re.sub(r"(background(?:-color)?|(?<!-)color|border-color):\s*(#[0-9a-fA-F]{3,8}\b|white\b)(?=\s*[;!}])", convert, head)
head += """<script>try{document.documentElement.dataset.theme=localStorage.getItem('breakouts-theme')==='light'?'light':'dark'}catch(e){document.documentElement.dataset.theme='dark'}</script><style>html[data-theme="dark"]{color-scheme:dark;--ink:#e8eef6;--muted:#91a0b3;--line:#253243;--bg:#080c12;--green:#20c997;--red:#f16d78;--accent:#172230;--border:#253243;""" + ";".join(k+":"+v for k,v in variables.items()) + """}html[data-theme="dark"] dialog{background:#111a25;color:var(--ink)}html[data-theme="dark"] .primary{background:#1c3d52;color:#e8eef6;border-color:#2e6b8a}#themeToggle{white-space:nowrap;min-width:34px}</style>"""
body = body.replace('<button id="sectorBtn">','<button id="themeToggle" type="button" aria-label="Switch to light mode" title="Change colour theme">☀</button><button id="sectorBtn">',1)
line = next(x for x in body.splitlines() if "function drawNow()" in x)
draw = line.replace("const ctx=cv.getContext('2d');","const ctx=cv.getContext('2d');const dark=document.documentElement.dataset.theme==='dark';",1)
assert draw != line
for old,new in {"#74807d":"#91a0b3","#edf0ee":"#1c2a39","#e7ebe9":"#253243","#242c29":"#c5d1d8","#27866c":"#20c997","#bd5a5a":"#f16d78","#916923":"#eab96b"}.items():
    draw=draw.replace("'"+old+"'", "(dark?'"+new+"':'"+old+"')")
draw=draw.replace("up?'#fff':col","up?(dark?'#151b20':'#fff'):col")
body=body.replace(line,draw,1)
body=body.replace("colorTheme:'light'","colorTheme:document.documentElement.dataset.theme==='dark'?'dark':'light'")
body=body.replace("const k=(active?sym:'demo')+'|'+tab;","const k=(active?sym:'demo')+'|'+tab+'|'+document.documentElement.dataset.theme;")
body=body.replace("let chartSeriesCache=new WeakMap();","document.addEventListener('breakouts-theme-change',()=>draw());let chartSeriesCache=new WeakMap();",1)
body=body.replace("function refreshProvider(){","document.addEventListener('breakouts-theme-change',()=>refreshProvider());\nfunction refreshProvider(){",1)
assert "</body></html>" in body
body=body.replace("</body></html>", """<script>(()=>{const b=document.getElementById('themeToggle');if(!b)return;function sync(){const dark=document.documentElement.dataset.theme==='dark';b.textContent=dark?'☀':'☾';b.setAttribute('aria-label',dark?'Switch to light mode':'Switch to dark mode');b.setAttribute('aria-pressed',String(dark))}sync();b.addEventListener('click',()=>{const next=document.documentElement.dataset.theme==='dark'?'light':'dark';document.documentElement.dataset.theme=next;try{localStorage.setItem('breakouts-theme',next)}catch(e){}sync();document.dispatchEvent(new Event('breakouts-theme-change'))})})();</script></body></html>""",1)
out=head+sep+body
assert out.count('id="themeToggle"') == 1 and 0 < len(out)-len(s) < 15000
# Common final pass for both personal browser and precomputed EOD modes.
from apply_swing import install
# Make the exchange calendar available before any local scan or sync.
report=p.parent/'data'/'forward.json'
if report.exists():
    calendar=json.loads(report.read_text(encoding='utf8'))['calendar']
    payload=json.dumps(calendar,separators=(',',':')).replace('<','\\u003c')
    out=out.replace('</head>','<script>window.exchangeSessions='+payload+'</script></head>',1)
from apply_upgrade import install as install_upgrade
p.write_text(install_upgrade(install(out), asset_dir=p.parent/'scripts'),encoding="utf-8")
print("Dark mode and upgrade suite applied")
