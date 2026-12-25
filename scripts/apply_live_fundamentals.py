#!/usr/bin/env python3
"""Replace embedded MCapital snapshots in the published app with live NSE XBRL data."""
from pathlib import Path
import json, re, sys

p = Path(sys.argv[1] if len(sys.argv) > 1 else "_site/index.html")
s = p.read_text(encoding="utf-8")
# Remove the manually exported event blob and replace static financial snapshots with empty,
# asynchronously hydrated containers. No MCapital payload is shipped to browsers.
s, n = re.subn(r'<script type="application/json" id="mcapitalData">.*?</script>',
               '<script type="application/json" id="mcapitalData">{}</script>', s, count=1, flags=re.S)
if n != 1:
    raise SystemExit("Expected embedded MCapital event snapshot not found")
s, n = re.subn(r'const qSeed=.*?;\nconst qRecords=new Map\(\);',
               'const qSeed={schema:"quarterly-v1",asOf:"2000-01-01",records:{}};\nconst qRecords=new Map();',
               s, count=1, flags=re.S)
if n != 1:
    raise SystemExit("Expected static quarterly seed not found")
# Preserve the existing provider snapshot as a clearly labelled fallback.
# Official NSE XBRL below takes precedence for quarterly results and ownership.
mc_match = re.search(r"const mcFull=(\{.*?\});\nconst mcURL=.*?;", s, flags=re.S)
if not mc_match:
    raise SystemExit("Expected embedded market-metrics baseline not found")
try:
    baseline = json.loads(mc_match.group(1))
except json.JSONDecodeError as exc:
    raise SystemExit(f"Embedded market-metrics baseline is invalid: {exc}")
date_match = re.search(r"mcDate='([^']*)'", mc_match.group(0))
baseline_date = date_match.group(1) if date_match else ""
baseline_payload = {
    "schema": 1,
    "asOf": baseline_date,
    "source": "MCapital third-party baseline; not NSE-verified",
    "q": baseline.get("q", {}),
    "m": baseline.get("m", {}),
    "p": baseline.get("p", {}),
    "s": baseline.get("s", {}),
    "i": baseline.get("i", []),
}
if not baseline_payload["m"]:
    raise SystemExit("Market-metrics baseline contains no company metrics")
baseline_path = p.parent / "data" / "company-metrics-baseline.json"
baseline_path.parent.mkdir(parents=True, exist_ok=True)
baseline_path.write_text(json.dumps(baseline_payload, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
replacement = "let mcFull={q:{},h:{},m:{},p:{},s:{},i:[]};\nlet mcURL='https://mcapital.in/tools/financial-market-data-downloader', mcDate='';"
s, n = re.subn(r"const mcFull=\{.*?\};\nconst mcURL=.*?;", lambda _: replacement, s, count=1, flags=re.S)
if n != 1:
    raise SystemExit("Could not replace embedded market-metrics snapshot")
s = s.replace("const mcapitalData=JSON.parse(document.getElementById('mcapitalData').textContent);",
              "let mcapitalData={};")
s = s.replace("const a=e('a','MCapital');a.href=mcURL;", "const a=e('a','Third-party baseline source');a.href=mcURL;")
s = s.replace("e('p','MCapital industry aggregates · Not mapped to the terminal’s separate technical sector labels.','qMeta')",
              "e('p','Third-party industry aggregates; fallback only, not verified NSE sector mapping.','qMeta')")
s = s.replace("' · MCapital export':' · Source-linked snapshot'", "' · Third-party baseline':' · Source-linked snapshot'")
s = s.replace("'MCapital export'", "'Third-party baseline'")
s = s.replace('MCapital baseline', 'third-party market metrics')
s = s.replace('MCapital', 'Third-party baseline')
s = s.replace('https://mcapital.in/tools/financial-market-data-downloader', 'https://mcapital.in/tools/financial-market-data-downloader')
s = s.replace("No matching NSE record in the MCapital snapshot (6 Oct–13 Dec 2026).",
              "No matching NSE filing was found in the automatically refreshed dataset.")

s, n = re.subn(r'const storySeed=.*?;\nconst storyRecords=new Map\(\);',
               'const storySeed={schema:"business-story-v1",asOf:"2000-01-01",records:{}};\nconst storyRecords=new Map();',
               s, count=1, flags=re.S)
if n != 1:
    raise SystemExit("Expected static company-story seed not found")
s = re.sub(r"fetch\('./data/quarterly\.json'.*?\.catch\(\(\)=>\{\}\);", "", s, count=1, flags=re.S)
s = re.sub(r"fetch\('./data/business-story\.json'.*?\.catch\(\(\)=>\{\}\);", "", s, count=1, flags=re.S)
s = s.replace(
    "function activityLoad(sym){if(activityCache.has(sym))return activityCache.get(sym);const p=(async()=>{",
    "function activityLoad(sym){if(!sym||/^DEMO-/i.test(sym))return Promise.resolve(null);if(activityCache.has(sym))return activityCache.get(sym);const p=(async()=>{",
)

# Hydrate all company-level fundamentals and events after the page's own data structures exist.
# Keep the large company feeds out of the startup waterfall. The dossier, story tab,
# and legacy filters request only the data they actually need.
hydrate = r"""
<script id="liveNseFundamentals">
(()=>{
  const status=(msg)=>{window.__t1FundamentalsStatus=msg;};
  let baselinePromise=null, liveFundamentalsPromise=null, liveEventsPromise=null, liveEventsPayload=null;
  let quarterlyPromise=null, businessStoryPromise=null, eventsReady=false, storiesReady=false;
  let legacyMetricsReady=false, liveFundamentalsLoaded=false;

  async function getLiveFundamentals(){
    if(!liveFundamentalsPromise) liveFundamentalsPromise=(async()=>{
      try{
        const r=await fetch('./data/live-fundamentals.json',{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(12000)});
        if(!r.ok){liveFundamentalsPromise=null;return null;}
        return await r.json();
      }catch{liveFundamentalsPromise=null;return null;}
    })();
    return liveFundamentalsPromise;
  }
  async function getLiveEvents(){
    if(eventsReady)return liveEventsPayload;
    if(!liveEventsPromise) liveEventsPromise=(async()=>{
      const r=await fetch('./data/live-events.json',{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(12000)});
      if(!r.ok)throw Error('NSE event feed HTTP '+r.status);
      const payload=await r.json(), map={};
      for(const x of payload.events||[])if(x?.symbol)
        (map[x.symbol]??=[]).push([x.date,x.tags||[],x.summary||x.title||'',x.url||'']);
      mcapitalData=map;eventsReady=true;liveEventsPayload=payload;
      return payload;
    })().finally(()=>{liveEventsPromise=null;});
    return liveEventsPromise;
  }
  async function getQuarterlySnapshot(){
    return null;
  }
  window.__t1GetLiveFundamentals=getLiveFundamentals;
  window.__t1GetLiveEvents=getLiveEvents;

  async function loadLegacyMetrics(){
    if(legacyMetricsReady&&liveFundamentalsLoaded)return mcFull;
    if(!baselinePromise) baselinePromise=(async()=>{
      const [br,d,quarterly]=await Promise.all([
        fetch('./data/company-metrics-baseline.json',{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(12000)}).catch(()=>null),
        getLiveFundamentals(),
        getQuarterlySnapshot()
      ]);
      const baseline=br?.ok?await br.json():{};
      const baseMc={
        q:baseline.q||{},h:baseline.h||{},m:baseline.m||{},
        p:baseline.p||{},s:baseline.s||{},i:Array.isArray(baseline.i)?baseline.i:[]
      };
      const h=d?.h&&typeof d.h==='object'&&!Array.isArray(d.h)?d.h:{},meta=d?.meta&&typeof d.meta==='object'&&!Array.isArray(d.meta)?d.meta:{},q=d?.q&&typeof d.q==='object'&&!Array.isArray(d.q)?d.q:{},m={...(baseMc.m||{})},qOut={};
      if(quarterly){try{qIngest(quarterly);lastKey='';refreshProvider();}catch(error){console.warn('Quarterly snapshot:',error);}}
      const symbols=new Set([...Object.keys(meta),...Object.keys(h)]);
      for(const sym of symbols){
        const v=meta[sym]||{};
        const rows=(Array.isArray(q[sym])?q[sym]:[]).filter(x=>Array.isArray(x)&&x.length>=6);
        if(rows.length){
          qOut[sym]=rows;
          qRecords.set(sym,{mc:false,basis:v.basis||'As filed',filed:v.filed||'',note:'Automatically refreshed NSE XBRL filing. '+(v.url||''),rows:rows.map(x=>({end:x[0],revenue:x[1],pat:x[2],eps:x[3],operatingProfit:x[4],operatingMargin:x[5],source:v.url||''}))});
        }
        const price=window.BC?.snapshot?.()?.metricsMap?.get?.(sym)?.close;
        const shares=Number(v.shares),eps=Number(v.ttm_eps);
        const marketCap=Number.isFinite(price)&&price>0&&Number.isFinite(shares)&&shares>0?price*shares/1e7:null;
        const pe=Number.isFinite(price)&&price>0&&Number.isFinite(eps)&&eps>0?price/eps:null;
        const holding=(Array.isArray(h[sym])?h[sym]:[]).slice().sort((a,b)=>String(b[0]).localeCompare(String(a[0])))[0];
        const row=Array.isArray(m[sym])?[...m[sym]]:[v.name||sym,null,null,null,null,null,null,null,null,null];
        if(v.name)row[0]=v.name;
        if(Number.isFinite(marketCap))row[1]=marketCap;
        if(Number.isFinite(pe))row[2]=pe;
        if(holding&&row[8]==null)row[8]=holding[1]??null;
        m[sym]=row;
      }
      const qMerged={...(baseMc.q||{})};
      for(const [sym,liveRows] of Object.entries(qOut)){
        const byPeriod=new Map((Array.isArray(qMerged[sym])?qMerged[sym]:[]).filter(r=>Array.isArray(r)&&r[0]).map(r=>[String(r[0]),r]));
        for(const row of liveRows)if(Array.isArray(row)&&row[0])byPeriod.set(String(row[0]),row);
        qMerged[sym]=[...byPeriod.values()].sort((a,b)=>String(b[0]).localeCompare(String(a[0]))).slice(0,20);
      }
      mcFull={q:qMerged,h:{...(baseMc.h||{}),...h},m,p:baseMc.p||{},s:baseMc.s||{},i:baseMc.i||[]};
      mcDate=baseline.asOf||'';
      const fundamentalsDate=d?.holdings_qe||d?.latest_filed||d?.results_qe||'';
      window.__bcMc={mc:mcFull,date:mcDate,fundamentalsDate,baselineSource:baseline.source||'Third-party fallback'};
      window.__bcFundamentalsDate=fundamentalsDate;
      const companies=Object.keys(mcFull.m).length;
      if(!companies&&!Object.keys(qMerged).length&&!Object.keys(h).length)
        throw Error('No validated company metrics are available');
      legacyMetricsReady=true;liveFundamentalsLoaded=!!d;
      status({ok:true,baselineOnly:!d,source:d?.source||baseline.source||'Third-party baseline',asOf:mcDate,companies,holdings:Object.keys(h).length});
      document.dispatchEvent(new CustomEvent('t1:fundamentals-updated',{detail:window.__t1FundamentalsStatus}));
      if(mode==='actual')scan();
      return mcFull;
    })().finally(()=>{baselinePromise=null;});
    return baselinePromise;
  }
  window.__t1LoadCompanyMetricsBaseline=loadLegacyMetrics;
  mcFilterBox.addEventListener('toggle',()=>{
    if(mcFilterBox.open)loadLegacyMetrics().catch(error=>{
      $('qCoverage').textContent='Company fundamentals unavailable: '+(error.message||'source error');
    });
  });
  $('fundamentalFilter').addEventListener('change',()=>{
    if($('fundamentalFilter').value!=='all')loadLegacyMetrics().catch(error=>{
      $('qCoverage').textContent='Quarterly fundamentals unavailable: '+(error.message||'source error');
    });
  });
  const priorIndustryClick=industryBtn.onclick;
  industryBtn.onclick=async event=>{
    try{await loadLegacyMetrics();priorIndustryClick.call(industryBtn,event);}
    catch(error){$('qCoverage').textContent='Industry fundamentals unavailable: '+(error.message||'source error');}
  };

  async function loadBusinessStory(){
    storiesReady=true;
    return storyRecords;
  }
  const renderStoryNow=renderBusinessStory;
  renderBusinessStory=function(sym){
    const result=renderStoryNow(sym);
    if(!storiesReady||!eventsReady){
      Promise.allSettled([loadBusinessStory(),getLiveEvents()]).then(()=>{
        if(tab==='story'&&selected===sym)renderStoryNow(sym);
      }).catch(error=>console.warn('Company story enrichment:',error));
    }
    return result;
  };
})();
</script>
"""
if 'id="liveNseFundamentals"' not in s:
    inner = hydrate[hydrate.index('>') + 1:hydrate.rindex('</script>')]
    # Insert inside the v0.7 adapter IIFE so mcFilterBox, industryBtn, qRecords, mcFull,
    # mcapitalData, storyRecords, and renderBusinessStory are directly in lexical scope.
    marker = '// Automatic sector reference, separated from official security classifications.'
    iife_close = s.rfind('})();', 0, s.index(marker)) if marker in s else -1
    if iife_close >= 0:
        s = s[:iife_close] + '\n/* id="liveNseFundamentals" */\n' + inner + '\n' + s[iife_close:]
    elif s.count("</body></html>") == 1:
        s = s.replace("</body></html>", hydrate + "</body></html>")
    else:
        raise SystemExit("Expected v0.7 adapter IIFE closing anchor before sector reference")
if "MCapital" in s:
    raise SystemExit("Legacy market-metrics branding remains in published HTML")
if "const qSeed={schema" not in s or "let mcFull={q:{},h:{},m:{},p:{},s:{},i:[]};" not in s:
    raise SystemExit("Legacy embedded financial snapshot was not removed")
p.write_text(s,encoding="utf-8")
