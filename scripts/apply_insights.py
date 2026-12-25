"""Install daily research, historical studies and price-only replay into both builds."""
from pathlib import Path
import json

def install(html,remote):
    def read(name):
        return Path(__file__).with_name(name).read_text(encoding='utf8')
    def swap(old,new):
        nonlocal html
        if html.count(old)!=1:
            raise ValueError('Missing unique research anchor '+old[:72])
        html=html.replace(old,new,1)

    if not remote:
        swap("Use TejHQ historical data, daily NSE reports and the EkDost mirror for personal research?",
             "Enable automatic refresh for personal research? Uses TejHQ history, NSE reports and EkDost. Checks for new sessions while the site is open.")
    swap('</head>','<style>'+read('insights.css')+'</style><script>'+read('daily_radar.js')+'\n'+read('insights.js')+'\n'+read('feeds.js')+'\n'+read('filing_data.js')+'\n'+read('call_insights.js')+'</script></head>')
    swap("window.studio?.market();filter();","window.studio?.market();window.marketStudies?.market();window.autoResearch?.refresh();window.swingPanel?.capture();filter();")
    # Closing Markets returns focus to a button. Keep the chart shortcuts
    # working there, without consuming text edits, browser shortcuts or replay.
    swap("""if(/INPUT|TEXTAREA|SELECT|BUTTON/.test(e.target.tagName)||document.querySelector('dialog[open]'))return;if(e.key==='ArrowRight')nav(1);if(e.key==='ArrowLeft')nav(-1)""",
         """if(!['ArrowLeft','ArrowRight'].includes(e.key)||e.defaultPrevented||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||
      e.target.isContentEditable||/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)||document.querySelector('dialog[open]')||
      e.target.tagName==='BUTTON'&&!(window.marketStudies?.browsing&&e.target.closest('.center,#deskNav,.mobiletabs')))return;
    e.preventDefault();if(!$('next').disabled)nav(e.key==='ArrowRight'?1:-1)""")
    swap("download.hidden=false;download.onclick=()=>{","""results.insertAdjacentHTML('beforeend',window.marketStudies?.simulated(logs,data)||'');
        download.hidden=false;download.onclick=()=>{""")
    # A provider frame cannot reliably tell us whether it displayed a stock.
    # Keep all reports native, even if the network or an external site is down.
    def section(start,end,replacement):
        a=html.index(start)
        b=html.index(end,a)
        swap(html[a:b],replacement+'\n')
    section('function addWidget(', '// Annual-report research:', '')
    section('function annualWidget(', '// Native quarterly pilot:', '')
    section("const source=e('a','Company research ↗')", "const imp=e('button','Import earnings JSON')",
            "$('financeMount').append(financeHost);")
    section(" const slug='NSE-'+encodeURIComponent(sym||'');source.href=",
            " const k=(active?sym:'demo')", '')
    # Integrate the dated call notes into the same list as the exchange
    # documents. Keep the separate corporate developments archive.
    swap('window.businessStoryEngine={normalize:normalizeStories,records:storyRecords,activityNormalize};',
         'window.businessStoryEngine={normalize:normalizeStories,records:storyRecords,activityNormalize,mcapRows};')
    section(" const calls=rows.filter(x=>x[1].includes('earnings_call'));"," function item(x){", '')
    section(" if(calls.length){panel.append(item(calls[0]));", " const news=e('section',undefined,'storyBlock');", '')
    swap("news.append(e('h3','Corporate developments'));","news.append(e('h3','Earlier developments · MCapital snapshot'));")
    swap("const hasMcapital=renderMcapital(root,sym);","""const brief=e('div'),auto=e('div'),calls=e('div');root.append(brief,calls,auto);
 businessReadout(brief,sym);callReview.view(calls,sym);window.autoResearch?.panel(auto,sym,'story');
 root.append(researchBar(sym+' business',sym,true));""")
    section("  overview.append(e('p','Loading company profile…'", " if(r){const start=root.children.length;",
            """  profileReport(overview,sym);
 }
 const archive=archiveBlock('Earlier developments');
 const hasMcapital=renderMcapital(archive,sym);if(hasMcapital)root.append(archive);""")
    # Legacy snapshot fallback is removed by apply_live_fundamentals.py.
    section(" const native=e('div'),widget=e('div');host.append(native,widget);",
            ' },220);', " companyReports(host,sym);")
    swap('function refreshProvider(){',read('filing_desk.js')+'\n'+read('research_panels.js')+'\n'+read('call_panels.js')+'\nfunction refreshProvider(){')
    swap('function qRender(parent,sym){\n const r=qRecords.get(sym);','function qRender(parent,sym,r=qRecords.get(sym)){\n ')
    # The live-fundamentals builder may already have rewritten this source label.
    # Apply the enhancement only when the legacy anchor is still present.
    legacy_source="(r.mc?' · MCapital export':' · Source-linked snapshot')"
    if legacy_source in html:
        swap(legacy_source,
             "(r.automatic?' · NSE via Fundamentals Desk':r.mc?' · MCapital export':' · Source-linked snapshot')")
    swap("'* Derived from half-year less September quarter; no EPS inferred.'",
         "r.automatic?'* Period derived by the data provider. Verify before comparison.':'* Derived from half-year less September quarter; no EPS inferred.'")
    swap("function mcPass(sym){const a=mcFull.m[sym],","function mcPass(sym){const last=reports.price(sym),holding=reports.owners.get(sym),a=mcFull.m[sym],")
    swap("pe:a?.[2]>0?a[2]:null,cap:a?.[1]","pe:last.date?last.pe:a?.[2]>0?a[2]:null,cap:last.date?last.cap:a?.[1]")
    swap("if(instPick.value){const f=qNum(cur?.[2])","if(instPick.value){const f=holding?holding.values.fii?.[1]>0:qNum(cur?.[2])")
    swap(",d=qNum(cur?.[3])",",d=holding?holding.values.dii?.[1]>0:qNum(cur?.[3])")
    swap("metrics.filter(x=>Object.hasOwn(mcFull.m,x.symbol)).length};",
         "metrics.filter(x=>Object.hasOwn(mcFull.m,x.symbol)).length+reports.coverage()};")
    swap("mcFilterBox.append(mcControls);","mcFilterBox.append(mcControls,e('p','Filing data where covered. ROCE, debt and fallback values use the MCapital export dated '+mcDate+'.','reportSource'));")
    swap('activityCache.set(sym,p);', 'activityCache.set(sym,p);p.then(r=>{if(!r&&activityCache.get(sym)===p)activityCache.delete(sym)});')
    swap("window.breakoutsV07={adaptCli,mergeRecord};","""window.breakoutsV07={adaptCli,mergeRecord};
 let lastProviderCheck=Date.now();
 function refreshResearch(){
   if(mode!=='actual'||document.hidden||Date.now()-lastProviderCheck<3600000)return;
   lastProviderCheck=Date.now();annualCache.clear();activityCache.clear();lastKey='';refreshProvider();
 }
 setInterval(refreshResearch,300000);document.addEventListener('visibilitychange',refreshResearch);""")
    engine=(Path(__file__).parent.parent/'validation'/'entries.cjs').read_text(encoding='utf8')
    shared=engine[engine.index('function triggers('):engine.index('function bucket(')]
    historical=json.loads((Path(__file__).resolve().parent.parent/'data'/'edge-history.json').read_text())
    assert len(historical['blocks'])==5 and historical['h']==20
    blocks=json.dumps(historical,separators=(',',':')).replace('<',r'\u003c')
    evidence=read('edge.js')+'\n'+read('edge_view.js').replace('/* HISTORICAL BLOCKS */null',blocks)
    forward=read('forward_matches.js').replace('/* ENTRY MATH */',shared)+'\n'+read('forward_view.js')
    swap('</body></html>','<script>'+read('auto_research.js')+'</script><script>'+read('insights_ui.js').replace('/* DAILY VIEW */',read('radar_view.js')+'\n'+read('markets.js')+'\n'+read('performance_view.js')+'\n'+forward+'\n'+evidence)+'</script></body></html>')
    # The legacy single-file template is shared with the feed builders. Strip
    # the retired market import screens in both deployed browser variants.
    section('<summary aria-label="Data and tools">','</div></header>',"""<summary aria-label="Tools">Tools <span aria-hidden="true">⌄</span></summary>
      <div class="utilityItems">
        <button id="healthOpen">Data health</button><button id="dataBtn">Backup &amp; storage</button>
        <button id="tourOpen">Quick tour</button>
      </div></details><button hidden id="nseDiag-open" type="button">NSE feed diagnostics</button>""")
    swap('<button id="sectorBtn">Industries</button>','<button hidden id="sectorBtn">Industries</button>')
    if "$('importBtn').before(wrap);" in html:
        swap("$('importBtn').before(wrap);","$('utilityMenu').after(wrap);")
    section('<dialog id="importDialog">','<dialog id="dataDialog">','')
    section('<dialog id="earnDialog">','<script type="application/json" id="mcapitalData">','')
    section('async function doImport(){','function setMode(m){','')
    section("$('editEarnings').onclick=", "$('dataBtn').onclick=", '')
    section('const masterDialog=document.createElement(', 'const sectorDialog=document.createElement(', '')
    section('const intelDialog=document.createElement(', 'renderIntel();\n\n/* v0.7:', '')
    section("const imp=e('button','Import earnings JSON')","let tab='finance',", '')
    section('imp.onclick=()=>{const sym=selected;', "const old=renderStock;renderStock=", '')
    swap('<button id="editEarnings" style="margin-top:9px">Edit earnings records</button>', '')
    swap('<div id="importMount"></div>','')
    swap("['clearPreset','actualBtn','demoBtn']","['clearPreset']")
    swap("$('referenceRefresh').onclick=()=>refreshSectorReference(true);","")
    html=html.replace('masterStatus();','')
    if remote:
        swap('x.industry=manual.industry||ref.sector','x.industry=manual.industry||window.autoResearch?.sector(sym)||ref.sector')
        swap('||!!ref.sector&&!x.excluded','||!!x.industry&&!x.excluded')
    swap('industry:manual.industry||ref.sector', 'industry:manual.industry||window.autoResearch?.sector(symbol)||ref.sector')
    swap("||!!ref.sector&&!excluded","||!!info.industry&&!excluded")
    swap('Mapping unavailable; retry or import an official CSV','Secondary sector reference unavailable')
    swap('No sector mapping yet. Use Data & tools → Universe data.','Waiting for automatic sector coverage.')
    swap('Use Data & tools → Universe data to refresh classifications.','Sector labels refresh automatically where available.')
    swap('Import price history','Sync to load prices')
    swap('No imported prices yet. Use Import EOD.','Choose Sync to load prices.')
    swap('No verified quarterly data imported. Add figures and source links; no invented financials.','No local records. Check Financials for automatic coverage.')
    swap('Import a research pack or open the filings.','Check the original filings.')
    swap('Reporting basis will appear after import.','Reporting basis unavailable.')
    swap('Data & methodology','Backup &amp; storage')
    swap('Clear imported prices','Clear saved prices')
    swap('Clear all imported prices in this browser?', 'Clear saved prices in this browser?')
    swap('Imported symbols:', 'Saved symbols:')
    swap('eligible imported stocks','eligible stocks')
    swap("notice(storeError)}})();", "notice(storeError)}finally{window.dispatchEvent(new Event('prices-ready'))}})();")
    swap("beforeReferenceMode(m);if(m==='actual')refreshSectorReference()",
         "beforeReferenceMode(m);if(m==='actual'){window.dispatchEvent(new Event('prices-active'));refreshSectorReference()}")
    html=html.replace('DEMO · SYNTHETIC','SAMPLE PRICES')
    swap('Demo prices and symbols are synthetic. Click Sync to load real EOD prices.',
         'Sample stocks and prices · Choose Sync to load end-of-day data.')
    if not remote:
        swap("['runImport','clearActual','importBtn','actualBtn','demoBtn','scanBtn']", "['clearActual','scanBtn']")
        section('const runSync=(manual,rebuild=false)=>','})();\n\n// Company research records',read('refresh_prices.js'))
        swap('See Data & tools → EOD data terms.', 'See Tools → Backup & storage → EOD data terms.')
    swap('</head>', '<style>'+read('onboarding.css')+read('workspace.css')+'</style></head>')
    swap('</body></html>', '<script>'+read('onboarding.js')+'</script></body></html>')
    return html
