#!/usr/bin/env python3
"""Replace embedded MCapital snapshots in the published app with live NSE XBRL data."""
from pathlib import Path
import re, sys

p = Path(sys.argv[1] if len(sys.argv) > 1 else "_site/index.html")
s = p.read_text(encoding="utf-8")
# Remove the manually exported event blob and replace static financial snapshots with empty,
# asynchronously hydrated containers. No MCapital payload is shipped to browsers.
s, n = re.subn(r'<script type="application/json" id="mcapitalData">.*?</script>',
               '<script type="application/json" id="mcapitalData">{}</script>', s, count=1, flags=re.S)
if n != 1:
    raise SystemExit("Expected embedded MCapital event snapshot not found")
s, n = re.subn(r'const qSeed=.*?;\nconst qRecords=new Map\(\);',
               'const qSeed={schema:"quarterly-v1",asOf:"",records:{}};\nconst qRecords=new Map();',
               s, count=1, flags=re.S)
if n != 1:
    raise SystemExit("Expected static quarterly seed not found")
s, n = re.subn(r'const mcFull=.*?;\nconst mcURL=.*?;',
               "let mcFull={q:{},h:{},m:{},p:{},s:{},i:[]};\nlet mcURL='https://www.nseindia.com/companies-listing/corporate-integrated-filing', mcDate='';",
               s, count=1, flags=re.S)
if n != 1:
    raise SystemExit("Expected embedded MCapital financial dataset not found")
s = s.replace("const mcapitalData=JSON.parse(document.getElementById('mcapitalData').textContent);",
              "let mcapitalData={};")
s = s.replace("const a=e('a','MCapital');a.href=mcURL;", "const a=e('a','NSE XBRL filings');a.href=mcURL;")
s = s.replace("e('p','MCapital industry aggregates · Not mapped to the terminal’s separate technical sector labels.','qMeta')",
              "e('p','Industry aggregates are shown only when a verified sector dataset is available.','qMeta')")
s = s.replace("' · MCapital export':' · Source-linked snapshot'", "' · NSE XBRL':' · Source-linked snapshot'")
s = s.replace("'MCapital export'", "'NSE XBRL filing feed'")
s = s.replace('MCapital', 'NSE XBRL')
s = s.replace('https://mcapital.in/tools/financial-market-data-downloader', 'https://www.nseindia.com/companies-listing/corporate-integrated-filing')
s = s.replace("No matching NSE record in the MCapital snapshot (6 Oct–13 Dec 2026).",
              "No matching NSE filing was found in the automatically refreshed dataset.")

s, n = re.subn(r'const storySeed=.*?;\nconst storyRecords=new Map\(\);',
               'const storySeed={schema:"business-story-v1",asOf:"",records:{}};\nconst storyRecords=new Map();',
               s, count=1, flags=re.S)
if n != 1:
    raise SystemExit("Expected static company-story seed not found")
s = re.sub(r"fetch\('./data/quarterly\.json'.*?\.catch\(\(\)=>\{\}\);", "", s, count=1, flags=re.S)
s = re.sub(r"fetch\('./data/business-story\.json'.*?\.catch\(\(\)=>\{\}\);", "", s, count=1, flags=re.S)

# Hydrate all company-level fundamentals and events after the page's own data structures exist.
hydrate = r"""
<script id="liveNseFundamentals">
(async()=>{
  const status=(msg)=>{window.__t1FundamentalsStatus=msg;};
  try{
    const [fr,er]=await Promise.all([
      fetch('./data/live-fundamentals.json',{cache:'no-store'}),
      fetch('./data/live-events.json',{cache:'no-store'}).catch(()=>null)
    ]);
    if(!fr.ok)throw Error('NSE XBRL fundamentals feed unavailable');
    const d=await fr.json();
    if(!d||(!Object.keys(d.q||{}).length&&!Object.keys(d.h||{}).length))throw Error('NSE XBRL feed has no validated quarterly results or ownership filings');
    const h=d.h||{}, meta=d.meta||{}, q=d.q||{}, m={}, qOut={};
    // Include ownership-only symbols as well as financial-result symbols. The
    // previous meta-only loop silently omitted ownership coverage for issuers
    // that had a valid SHP filing but no accepted quarterly-results record.
    const symbols=new Set([...Object.keys(meta),...Object.keys(h)]);
    for(const sym of symbols){
      const v=meta[sym]||{};
      const rows=(q[sym]||[]).filter(x=>Array.isArray(x)&&x.length>=6);
      if(rows.length){
        qOut[sym]=rows;
        qRecords.set(sym,{mc:false,basis:v.basis||'As filed',filed:v.filed||'',note:'Automatically refreshed NSE XBRL filing. '+(v.url||''),rows:rows.map(x=>({end:x[0],revenue:x[1],pat:x[2],eps:x[3],operatingProfit:x[4],operatingMargin:x[5],source:v.url||''}))});
      }
      const price=window.BC?.snapshot?.()?.metricsMap?.get?.(sym)?.close;
      const shares=Number(v.shares), eps=Number(v.ttm_eps);
      const marketCap=Number.isFinite(price)&&price>0&&Number.isFinite(shares)&&shares>0?price*shares/1e7:null;
      const pe=Number.isFinite(price)&&price>0&&Number.isFinite(eps)&&eps>0?price/eps:null;
      const holding=(h[sym]||[]).slice().sort((a,b)=>String(b[0]).localeCompare(String(a[0])))[0];
      m[sym]=[v.name||sym,marketCap,pe,null,null,null,null,null,holding?.[1]??null,''];
    }
    mcFull={q:qOut,h,m,p:{},s:{},i:[]};
    mcDate=d.holdings_qe||d.latest_filed||d.results_qe||'';
    // Refresh the shared reference consumed by the terminal and FII/DII suite.
    window.__bcMc={mc:mcFull,date:mcDate};
    if(er?.ok){
      const ev=await er.json(), map={};
      for(const x of ev.events||[])if(x?.symbol){
        (map[x.symbol]??=[]).push([x.date,x.tags||[],x.summary||x.title||'',x.url||'']);
      }
      mcapitalData=map;
    }
    status({ok:true,source:d.source||'NSE XBRL',asOf:mcDate,companies:Object.keys(qOut).length,holdings:Object.keys(h).length});
    document.dispatchEvent(new CustomEvent('t1:fundamentals-updated',{detail:window.__t1FundamentalsStatus}));
  }catch(e){status({ok:false,error:String(e)});console.warn('T1 NSE XBRL refresh:',e);}
})();
</script>
"""
if 'id="liveNseFundamentals"' not in s:
    if s.count("</body></html>") != 1:
        raise SystemExit("Expected one closing body/html anchor")
    s=s.replace("</body></html>",hydrate+"</body></html>")
if "mcapital.in" in s or "MCapital" in s:
    raise SystemExit("Legacy MCapital source or branding remains in published HTML")
if "const qSeed={schema" not in s or "let mcFull={q:{},h:{},m:{},p:{},s:{},i:[]};" not in s:
    raise SystemExit("Legacy embedded financial snapshot was not removed")
p.write_text(s,encoding="utf-8")
