"""Final Pages integration. Abort if the upstream structure no longer matches."""
from pathlib import Path

def studio(html, remote):
    def read(name):
        return Path(__file__).with_name(name).read_text(encoding='utf8')

    def swap(old,new):
        nonlocal html
        if html.count(old)!=1:
            raise ValueError('Expected a single anchor for '+old[:72])
        html=html.replace(old,new,1)

    def replace_range(start,end,body):
        nonlocal html
        a=html.index(start)
        b=html.index(end,a)
        html=html[:a]+body+'\n'+html[b:]

    if not remote:
        swap('</head>','<script>'+read('daily.js')+'</script></head>')
        replace_range('function loadDB(){','function writeDB(', 'function loadDB(){return readDailyDB(db)}')
        swap('if(clear)s.clear();',"if(clear){s.clear();t.objectStore('meta').clear()}")
        replace_range('const compactAnchors=','const status=(text,kind=', '')
        replace_range('async function catchUp(out,base,issues,baseline){',' const {parquetReadObjects}',"""
 self.onmessage=async e=>{try{
   const {incremental,options}=e.data;
   if(incremental){
     const {out,base,issues,revision}=incremental;
     const next=await fetchDaily(out,base,issues,options);
     self.postMessage({...next,revision});
     return;
   }
""")
        swap('const dedup=a.filter((r,i)=>!i||r[0]!==a[i-1][0]);',"""const dedup=a.filter((r,i)=>{
          if(!i||r[0]!==a[i-1][0])return true;
          if(r.some((v,j)=>v!==a[i-1][j]))throw Error('Conflicting historical price for '+s+' on '+r[0]);
          return false;
        });""")
        # Retain completed archive downloads for a retry. Reuse only the same immutable revision.
        replace_range("const res=await fetch(root+'/resolve/'", "const rows=await parquetReadObjects", """
const uri=root+'/resolve/'+revision+'/prices_adjusted/nse_'+year+'.parquet?download=true';
const cache=revision==='main'?null:await caches.open('breakouts-eq-checkpoints-v2').catch(()=>null);
let res=cache?await cache.match(uri):null;
if(!res){
  res=await fetch(uri,{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(180000)});
  if(!res.ok)throw Error('Source HTTP '+res.status+' for '+year);
  if(cache)try{await cache.put(uri,res.clone())}catch{}
}
const bytes=await res.arrayBuffer();""")
        replace_range("if(active<100||count<10000)", "}catch(err){self.postMessage({error:err.message", """
if(active<1000||count<10000)throw Error('Incomplete historical archive');
const next=await fetchDaily(out,latest,Object.create(null),options);
self.postMessage({...next,out,snapshots:[],revision});
""")
        swap('async function sync(manual=false){','async function sync(manual=false,rebuild=false){')
        swap("Use TejHQ NSE end-of-day data for your own personal research only?", "Use TejHQ historical data, daily NSE reports and the EkDost mirror for personal research?")
        replace_range(" const yearsCount=2,year=", " }catch(e){const cached=localLatest()", """
 try{
   await updatePersonal({base:localLatest(),workerMain,status,manual,rebuild});
""")
        swap("if(worker)worker.terminate();if(url)URL.revokeObjectURL(url);busy=false;","busy=false;")
        swap("const runSync=manual=>","const runSync=(manual,rebuild=false)=>")
        swap("await sync(manual);","await sync(manual,rebuild);")
        swap("else sync(manual);};button.onclick=()=>runSync(true);","""else sync(manual,rebuild);};button.onclick=()=>runSync(true);
 const rebuild=document.createElement('button');
 rebuild.textContent='Rebuild history';
 rebuild.id='rebuildHistory';
 rebuild.onclick=()=>{if(!busy&&confirm('Re-download and verify historical prices? Your existing prices stay until the replacement passes checks.'))runSync(true,true)};
 $('utilityMenu').querySelector('.utilityItems').append(rebuild);""")
        swap("const interval=age>3?60*60*1000:6*60*60*1000;",
             "if(localLatest()===Swing.expected())return;const interval=30*60*1000;")
        swap("metadata.source||'Local import'", "metadata.latestProvider||metadata.source||'Local import'")
        swap("metadata.source||'Imported files'", "metadata.latestProvider||metadata.source||'Imported files'")
        swap("metadata.bridgeVersion?'EOD · BRIDGED'", "metadata.bridgeVersion?'EOD · CHECKED DATES'")
    swap('</head>', '<style>'+read('studio.css')+'</style><script>'+read('lab.js')+'</script></head>')
    # Retain the application's existing redraw hooks without installing two canvas controllers.
    replace_range('let chartSeriesCache=new WeakMap();','function csvRows(text){',
                  'function draw(){window.proChart?.draw()}')
    # Use the same failed-pivot exclusion for today's radar, replay and historical tests.
    swap('gap<0&&gap>=-3,forming=', 'gap<0&&gap>=-3&&!Lab.signals(a).failed,forming=')
    swap("x.stale?'Stale':x.extended?", "x.stale?'Stale':x.failed?'Failed break':x.extended?")
    swap('<small>RS ${x.rs??', """<small class="${x.failed?'riskFlag':''}">RS ${x.rs??""")
    swap('const pool=metrics.filter', "Lab.decorate(metrics,data,mode==='demo',"+('remote' if remote else 'false')+");const pool=metrics.filter")
    swap("window.swingUI?.market();filter();","window.swingUI?.market();window.studio?.market();filter();")
    swap("renderEarnings();risk();draw();window.swingUI?.stock()","renderEarnings();risk();draw();window.swingUI?.stock();window.studio?.stock()")
    swap('<b class="num">${fmt(x.close,2)}</b>',"${window.studio?.spark(data[x.symbol])||''}"+'<b class="num">${fmt(x.close,2)}</b>')
    swap("const a=makeTable(['Metric','Latest','YoY','QoQ']);","window.studio?.trendCard(card,r);const a=makeTable(['Metric','Latest','YoY','QoQ']);")
    swap('</body></html>', '<script>'+read('chart.js')+'\nwindow.proChart=ChartDesk;</script><script>'+read('studio.js')+'</script></body></html>')
    swap('</head>', '<style>'+read('screen.css')+'</style><script>'+read('screen.js')+'</script></head>')
    stage="stage(x)+(x.vcp?' · VCP':x.tight?' · Tight':'')"
    swap(stage, 'window.swingPanel?.label(x)||('+stage+')')
    swap('window.studio?.stock()', 'window.studio?.stock();window.swingPanel?.stock()')
    swap('window.swingUI={market,stock,readFills:', 'window.swingUI={market,stock,get session(){return {view,latest,source,stale}},readFills:')
    swap('</body></html>', '<script>'+read('screen_ui.js')+'</script></body></html>')
    from apply_insights import install
    return install(html,remote)
