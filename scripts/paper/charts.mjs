// Only the public chart fields cross into the isolated renderer.
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import E from '../intraday_engine.js';

const validDay=x=>typeof x==='string' && /^20\d\d-\d\d-\d\d$/.test(x) &&
  Number.isFinite(Date.parse(x)) && new Date(x).toISOString().slice(0,10)===x;
const positive=x=>Number.isFinite(x) && x>0;

// T1 daily data is [session, open, high, low, close, volume]. Swing can
// report an exit one or more sessions late. Never plot a later candle.
export function dailyPanel(e,rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length>3000 || !validDay(e.day) ||
      !E.validSymbol(e.symbol) || !['Swing','ALPHA'].includes(e.lab) ||
      !['BUY','SELL'].includes(e.side) || !positive(e.price)) return null;
  let end=-1;
  for (let i=0;i<rows.length;i++) {
    const row=rows[i];
    if (!Array.isArray(row) || !validDay(row[0]) || (i && row[0]<=rows[i-1][0])) return null;
    if (row[0]===e.day) end=i;
  }
  if (end<0) return null;
  // Keep the last 50 sessions, plus 19 prior closes for the first moving average.
  const data=rows.slice(Math.max(0,end-68),end+1);
  if (data.some(b=>b.length!==6 || !E.validBar(b.slice(1)) ||
      !Number.isFinite(b[5]) || b[5]<0) || !positive(data.at(-1)[5])) return null;
  const first=Math.max(0,data.length-50);
  const bars=data.slice(first).map(([date,o,h,l,c,volume],t)=>{
    const i=first+t;
    const sma=i<19?null:data.slice(i-19,i+1).reduce((sum,b)=>sum+b[4],0)/20;
    return {t,date,o,h,l,c,volume,sma};
  });
  return {mode:'daily',symbol:e.symbol,lab:e.lab,side:e.side,date:e.day,fill:e.price,
    stop:e.side==='BUY' && positive(e.stop)?e.stop:null,bars};
}

// One photo or one Telegram album. On busy scans, stack up to four charts
// per page. The caption links to the full T1 list if it cannot fit every row.
export function renderCharts(list) {
  const pages=[], shown=list.slice(0,40), perPage=Math.ceil(shown.length/10);
  for (let i=0;i<shown.length;i+=perPage) {
    const bytes=execFileSync('/usr/bin/python3',['-I',fileURLToPath(new URL('./screen_chart.py',import.meta.url))],{
      input:JSON.stringify(shown.slice(i,i+perPage)),env:{LANG:'C.UTF-8',PATH:'/usr/bin:/bin'},
      stdio:['pipe','pipe','pipe'],maxBuffer:4*1024*1024,timeout:4000
    });
    if (bytes.toString('hex',0,8)!=='89504e470d0a1a0a') throw Error('chart');
    pages.push(bytes);
  }
  return pages;
}

export function outcome(res,chat,count) {
  if (res?.code) return 'rejected';
  const results=Array.isArray(res?.result)?res.result:[res?.result];
  return results.length===count && results.every(m=>m?.chat?.id===chat && m.chat.type==='channel' && m.message_id>0)?'sent':'unknown';
}
