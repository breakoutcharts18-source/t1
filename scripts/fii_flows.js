(() => {
'use strict';
const valid=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=100;
const quarter=d=>/^\d{4}-(03-31|06-30|09-30|12-31)$/.test(d);
const shift=(d,n)=>{const x=new Date(d+'T00:00:00Z');return new Date(Date.UTC(x.getUTCFullYear(),x.getUTCMonth()-3*n+1,0)).toISOString().slice(0,10)};
const delta=(a,b)=>valid(a)&&valid(b)?Math.round((a-b)*100)/100:null;
function ownership(h,m,period,n,filings=false){
 return Object.entries(h).flatMap(([symbol,history])=>{
  const a=history.find(r=>r[0]===period),b=history.find(r=>r[0]===shift(period,n));
  if(!valid(a?.[2]))return [];
  // Only validated filing rows have provider changes. Archive columns 5/6
  // have different meanings. Never fill a missing prior percentage by subtraction.
  const reported=(i)=>filings&&n===1&&Number.isFinite(a[i])?a[i]:null;
  const change=delta(a[2],b?.[2])??reported(5);if(change===null)return [];
  let streak=0;for(let i=0;i<40;i++){const x=history.find(r=>r[0]===shift(period,i)),y=history.find(r=>r[0]===shift(period,i+1));if(!(delta(x?.[2],y?.[2])>0))break;streak++}
  return [{symbol,name:m[symbol]?.[0]||symbol,previous:b?.[2]??null,current:a[2],change,diiCurrent:valid(a[3])?a[3]:null,dii:delta(a[3],b?.[3])??reported(6),streak,history:history.filter(r=>quarter(r[0])).sort((a,b)=>b[0].localeCompare(a[0]))}];
 });
}
const iso=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
function clean(row){
 if(!row||!iso(row.date)||typeof row.symbol!=='string'||!row.symbol.trim()||typeof row.investor!=='string'||!row.investor.trim()||!['buy','sell'].includes(row.side)||typeof row.valueCr!=='number'||!Number.isFinite(row.valueCr)||row.valueCr<=0||!['NSE','BSE'].includes(row.exchange))return null;
 const out={date:row.date,symbol:row.symbol.trim().toUpperCase(),name:String(row.name||row.symbol),investor:row.investor.trim(),classification:String(row.classification||'Unclassified disclosed client'),dealType:String(row.dealType||'Imported'),side:row.side,valueCr:row.valueCr,exchange:row.exchange};
 if(typeof row.quantity==='number'&&Number.isFinite(row.quantity)&&row.quantity>0)out.quantity=row.quantity;
 if(typeof row.price==='number'&&Number.isFinite(row.price)&&row.price>0)out.price=row.price;
 return out;
}
function mergeDeals(...sets){const map=new Map();for(const r of sets.flat()){const x=clean(r);if(!x)continue;const k=[x.date,x.symbol,x.investor.toLowerCase(),x.side,x.exchange,x.dealType||'',x.quantity??'',x.price??''].join('|');map.set(k,x)}return [...map.values()]}
function bounds(date){const [y,m,d]=date.split('-').map(Number),prefix=date.slice(0,7),last=new Date(Date.UTC(y,m,0)).getUTCDate();return [prefix+(d<=15?'-01':'-16'),prefix+'-'+(d<=15?'15':last)]}
function deals(rows,from,to){const map=new Map();for(const r of rows){if(r.date<from||r.date>to)continue;const x=map.get(r.symbol)||{symbol:r.symbol,name:r.name,buy:0,sell:0,days:new Set(),investors:new Set(),records:[]};x[r.side]+=r.valueCr;x.days.add(r.date);x.investors.add(r.investor);x.records.push(r);map.set(r.symbol,x)}return [...map.values()].map(x=>({...x,net:Math.round((x.buy-x.sell)*100)/100}))}
if(typeof module!=='undefined'&&module.exports){module.exports={ownership,mergeDeals,deals,bounds,shift};return}
const init=()=>{
const header=document.querySelector('#utilityMenu .utilityItems');if(!header||document.getElementById('fiiOpen'))return;
const el=(tag,txt,cls)=>{const x=document.createElement(tag);if(txt!==undefined)x.textContent=txt;if(cls)x.className=cls;return x};
const style=el('style');style.textContent='#fiiDialog{width:min(980px,calc(100% - 20px));max-width:980px;max-height:90dvh;padding:14px;border-radius:10px;box-shadow:none;background:var(--bg);color:var(--ink);border:1px solid var(--line);overflow:auto}#fiiDialog .fiiControls{display:flex;flex-wrap:wrap;gap:7px;align-items:center;margin:12px 0}#fiiDialog .fiiHead{display:flex;align-items:center;justify-content:space-between;gap:8px}#fiiDialog h2{margin:0}#fiiDialog .fiiScroll{overflow:auto;max-height:55dvh}#fiiDialog table{white-space:nowrap;font-variant-numeric:tabular-nums;font-size:11px;border-collapse:collapse}#fiiDialog td{padding:6px 8px;border-bottom:1px solid var(--line)}#fiiDialog th{position:sticky;top:0;background:var(--bg);z-index:1;font-size:9.5px;letter-spacing:.04em;text-transform:uppercase;padding:7px 8px}#fiiDialog td:first-child{white-space:normal;min-width:140px}#fiiDialog .fiiNote{font-size:12px;color:var(--muted);line-height:1.5}#fiiDialog .fiiMore{margin-top:7px;border-radius:6px;padding:6px 9px;font-size:10.5px;color:var(--muted);background:var(--surface)}#fiiDialog .fiiDaily{padding:9px 11px;border:1px solid var(--line);border-radius:7px;margin:10px 0;overflow:auto;background:var(--surface,var(--bg))}#fiiDialog .fiiDaily h3{font-size:13px;margin:0 0 6px}#fiiDialog .fiiPos{color:var(--green);font-weight:650}#fiiDialog .fiiNeg{color:var(--red);font-weight:650}#fiiDialog input,#fiiDialog select,#fiiDialog button{background:var(--bg);color:var(--ink);border-color:var(--line);border-radius:6px;font-size:11px;min-height:29px;padding:5px 8px}#fiiDialog button[aria-pressed=true]{border-color:var(--green);color:var(--green);font-weight:700}#fiiDialog a{color:var(--green)}#fiiDialog .fiiDetail{margin:9px 0;padding:9px;border:1px solid var(--line);border-radius:7px;overflow:auto;background:var(--surface,var(--bg))}';document.head.append(style);
const open=el('button','FII & DII ownership');open.id='fiiOpen';open.type='button';header.prepend(open);
const d=el('dialog');d.id='fiiDialog';d.setAttribute('aria-label','Quarterly institutional ownership');document.body.append(d);
const top=el('div',undefined,'fiiHead'),close=el('button','Close');
top.append(el('h2','Quarterly ownership'),close);close.onclick=()=>d.close();
const dailyBox=el('section',undefined,'fiiDaily'),controls=el('div',undefined,'fiiControls'),note=el('p',undefined,'fiiNote'),status=el('p',undefined,'fiiNote');
const scroll=el('div',undefined,'fiiScroll'),detail=el('div',undefined,'fiiDetail'),more=el('button','Show more');
status.setAttribute('role','status');detail.hidden=true;
d.append(top,dailyBox,note,controls,status,scroll,detail);
const search=el('input');search.placeholder='Search stock';search.setAttribute('aria-label','Search stock');
const side=el('select');side.setAttribute('aria-label','Ownership change');
for(const [key,text] of [['up','FII increased'],['both','FII and DII increased'],['down','FII decreased'],['all','All stocks']])side.add(new Option(text,key));
controls.append(side,search);
let snapshot=null,snapshotPromise=null,limit=100,rows=[],request=0;
async function loadOwnershipSnapshot(){
 if(snapshot)return snapshot;
 if(snapshotPromise)return snapshotPromise;
 snapshotPromise=(async()=>{
  const response=await fetch('./data/fii-ownership.json',{cache:'no-cache',credentials:'same-origin'});
  if(!response.ok)throw Error('Ownership archive HTTP '+response.status);
  const payload=await response.json();
  if(!payload||payload.schema!==1||!payload.h||typeof payload.h!=='object'||!payload.m||typeof payload.m!=='object')
    throw Error('Invalid ownership archive');
  snapshot=payload;return snapshot;
 })().finally(()=>{snapshotPromise=null});
 return snapshotPromise;
}
const number=(n,d=2)=>n===null||n===undefined?'—':n.toLocaleString('en-IN',{maximumFractionDigits:d,minimumFractionDigits:d});
const signed=n=>n===null?'—':(n>0?'+':'')+number(n);
function table(headers,records){const t=el('table'),head=el('thead'),tr=el('tr'),body=el('tbody');for(const x of headers)tr.append(el('th',x));head.append(tr);for(const r of records){const tr=el('tr');for(const x of r){const td=el('td');if(x instanceof Node)td.append(x);else td.textContent=x;tr.append(td)}body.append(tr)}t.append(head,body);return t}
function colored(v,suffix=''){return el('span',signed(v)+suffix,v>0?'fiiPos':v<0?'fiiNeg':'')}
function stock(r){const box=el('div'),b=el('button',r.symbol);b.title='Show '+r.symbol+' details';b.onclick=()=>showDetail(r);box.append(b,el('div',r.name,'fiiNote'));return box}
function source(label,url){
  let ok=false;
  try{ok=new URL(url,location.href).protocol==='https:';}catch{}
  if(!ok)return el('span',label);
  const a=el('a',label+' ↗');a.href=url;a.target='_blank';a.rel='noopener noreferrer';return a;
}
function visibleRows(){
  const q=search.value.trim().toLowerCase();
  return rows.filter(r=>(side.value==='all'||(side.value==='down'?r.change<0:r.change>0&&(side.value!=='both'||r.dii>0)))&&
    (r.symbol+' '+r.name).toLowerCase().includes(q));
}
function showDetail(r){
  detail.hidden=false;
  detail.replaceChildren(el('b',r.symbol+' · '+r.name),table(['Quarter / filing','Filed on','FII %','DII %'],r.history.map(x=>[
    typeof x[10]==='string'&&/^https:\/\/nsearchives\.nseindia\.(?:com|in)\//.test(x[10])?source(x[0],x[10]):x[0],
    typeof x[8]==='string'?x[8]:'Historical archive',
    valid(x[2])?number(x[2]):'—',valid(x[3])?number(x[3]):'—'
  ])));
  if(mode==='actual'&&metrics.some(x=>x.symbol===r.symbol)){
    const b=el('button','Open chart');
    b.onclick=()=>{
      const queue=visibleRows().filter(x=>metrics.some(m=>m.symbol===x.symbol)).map(x=>x.symbol);
      d.close();
      if(window.BC?.openStock)window.BC.openStock(r.symbol,{
        list:queue.length?queue:[r.symbol],
        label:'FII / DII ownership',
        originRoute:'flows',
        originTitle:'FII / DII',
      });
      else{select(r.symbol);window.studio?.view('scan')}
    };
    detail.prepend(b);
  }
  detail.scrollIntoView({block:'nearest'});
}
function render(){
  detail.hidden=true;scroll.replaceChildren();more.remove();
  const list=visibleRows();
  status.textContent=list.length.toLocaleString('en-IN')+' matches · '+rows.length.toLocaleString('en-IN')+' stocks with a quarterly change';
  if(!list.length){scroll.append(el('p','No matching stocks. Check the filter and coverage.','fiiNote'));return}
  scroll.append(table(['Stock','FII %','FII Δ (pp)','DII %','DII Δ (pp)'],list.slice(0,limit).map(r=>[
    stock(r),number(r.current),colored(r.change),valid(r.diiCurrent)?number(r.diiCurrent):'—',r.dii===null?'—':colored(r.dii)
  ])));
  if(list.length>limit)scroll.after(more);
}
side.onchange=search.oninput=()=>{limit=100;render()};
more.onclick=()=>{limit+=100;render()};
let dailyReq=0;
async function loadDailyFlows(){
  const reqId=++dailyReq;
  dailyBox.replaceChildren(el('h3','Daily cash-market activity'));
  try{
    const response=await fetch('./data/fii-dii-activity.json',{cache:'no-store'});
    if(!response.ok)throw new Error('HTTP '+response.status);
    const payload=await response.json();
    if(reqId!==dailyReq||!d.open)return;
    const history=Array.isArray(payload.rows)?payload.rows:[];
    if(!history.length){dailyBox.append(el('p','Daily NSE FII/DII cash activity is not available yet.','fiiNote'));return;}
    const latest=history[0];
    const backfill=payload.history_backfill||{};
    dailyBox.append(el('p','NSE · '+latest.date+' · '+(payload.status==='available'?'Current feed':'Stale feed')+' · ₹ crore · '+history.length+' sessions retained'+
      (backfill.sessions?' · '+backfill.sessions+' historical sessions from tietiy.in (CC BY 4.0)':''),'fiiNote'));
    if(backfill.sessions&&backfill.source)dailyBox.append(source('Historical archive · tietiy.in',backfill.source));
    let shown=10;
    const historyTable=el('div');
    const renderHistory=()=>historyTable.replaceChildren(table(['Date','FII net','DII net','FII buy','FII sell','DII buy','DII sell'],
      history.slice(0,shown).map(x=>[x.date,colored(x.fii_net_cr),colored(x.dii_net_cr),number(x.fii_buy_cr,1),number(x.fii_sell_cr,1),number(x.dii_buy_cr,1),number(x.dii_sell_cr,1)])));
    renderHistory();dailyBox.append(historyTable);
    if(history.length>shown){
      const more=el('button','Show 30 more sessions','fiiMore');
      more.onclick=()=>{shown=Math.min(shown+30,history.length);renderHistory();if(shown>=history.length)more.remove();};
      dailyBox.append(more);
    }
  }catch(error){if(reqId===dailyReq&&d.open)dailyBox.append(el('p','Daily FII/DII cash activity unavailable. '+(error.message||''),'fiiNote'));}
}
async function refresh(){
  const id=++request;
  const [live,archivePayload]=await Promise.all([
    window.filingDesk?.comparison().catch(()=>null),
    loadOwnershipSnapshot().catch(()=>null)
  ]);
  if(id!==request||!d.open)return;
  const names=archivePayload?.m||{};
  let period=live?.dates?.[0];
  let next=period?ownership(live.h,names,period,1,true):[];
  note.replaceChildren();
  if(next.length){
    note.append('Exchange ownership filings',
      (live.saved?' · Includes saved data · checked from ':' · Checked ')+live.checked);
    const coverage=(live.quarterCounts||[]).map(x=>x.qe+': '+x.count).join(' · ');
    note.append(' · '+live.dates.length+' quarterly periods loaded'+(coverage?' · '+coverage:''));
    if(live.dates.length<5)note.append(' · Limited history: four-quarter comparisons and long streaks are incomplete.');
    note.append(' · Uses the provider’s reported quarterly change only when a prior filing is missing.');
  }else{
    const archive=archivePayload?.h||{};
    period=Object.values(archive).flatMap(history=>history.map(r=>r[0]).filter(quarter)).sort().at(-1);
    next=period?ownership(archive,names,period,1):[];
    if(next.length)note.append('Automatic NSE XBRL ownership comparison unavailable. Reopen after the next successful data refresh.');
  }
  rows=next.sort((a,b)=>b.change-a.change||a.symbol.localeCompare(b.symbol));
  controls.hidden=!rows.length;
  if(!rows.length){
    scroll.replaceChildren();detail.hidden=true;more.remove();
    status.textContent='Comparable filings unavailable. Reopen to retry.';return;
  }
  note.append(' · '+shift(period,1)+' → '+period+'. Changes are in percentage points (pp). Coverage depends on filings. Cash flows cannot be inferred.');
  render();
}
open.onclick=()=>{
  if(d.open)return;
  side.value='up';search.value='';limit=100;
  controls.hidden=detail.hidden=true;more.remove();scroll.replaceChildren();note.replaceChildren();
  status.textContent='Checking quarterly filings…';d.showModal();loadDailyFlows();refresh();
};
// Do not discard prior local imports. Keep the archive separate from filing data.
try{
  const past=mergeDeals(JSON.parse(localStorage.getItem('breakouts-fii-deals-v1')||'[]'));
  if(past.length){
    const saved=el('details');saved.append(el('summary','Previously saved deals · local archive'));
    saved.ontoggle=()=>{if(saved.open&&saved.children.length===1)saved.append(table(['Date','Stock','Investor','Side','₹ cr'],past.map(r=>[r.date,r.symbol,r.investor,r.side,number(r.valueCr)])))};
    d.append(saved);
  }
}catch{}
setInterval(()=>{if(d.open&&!document.hidden){loadDailyFlows();refresh()}},3600000);
};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
