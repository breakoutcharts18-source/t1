// 3BO daily rally + low-volume pause. All times are completed exchange sessions.
// The same signal code runs on the latest EOD and each historical prefix.
'use strict';
const assert = require('node:assert/strict');
const eps = 1e-10, finite = Number.isFinite, day = 86400000;
const horizons = [5, 10, 20, 40, 60], targets = [10, 20, 30, 50], fee = 0.4;
const round = v => finite(v) ? +v.toFixed(3) : null;
const rate = (n, d) => d ? round(100 * n / d) : null;

function valid(b){
  if(!Array.isArray(b)||b.length!==6)return false;
  const [,o,h,l,c,v]=b;
  return finite(o)&&finite(c)&&finite(h)&&finite(l)&&finite(v)&&v>0&&l>0&&h>=Math.max(c,o)&&l<=Math.min(c,o);
}
function pauses(a,i,limit){
  if(i<6)return [];
  const hits=[];
  for(let age=2;age<=5;age++){
    const j=i-age,r=a[j],gain=100*(r[4]/a[j-1][4]-1);
    if(gain<=5+eps*100||!(r[5]>0))continue;
    const prev=a[i-1][5]/r[5],last=a[i][5]/r[5];
    if(!(prev>0&&last>0&&prev<limit&&last<limit))continue;
    let high=0,low=Infinity,ok=true,min=Infinity,max=0;
    for(let k=j+1;k<=i;k++){
      const b=a[k];
      if(b[4]<r[1]||b[4]/r[4]>1.02+eps){ok=false;break}
      high=Math.max(high,b[2]);low=Math.min(low,b[3]);min=Math.min(min,b[4]);max=Math.max(max,b[4]);
    }
    if(!ok)continue;
    let volume=0;
    if(j>=20)for(let k=j-20;k<j;k++)volume+=a[k][5];
    hits.push({date:r[0],age,gain,prev:100*prev,last:100*last,open:r[1],cap:r[4]*1.02,
      high:r[2],low:r[3],min,max,range:100*(high/low-1),multiple:volume>0?20*r[5]/volume:null,
      distance:100*Math.abs(r[2]/a[i][4]-1),gap:100*(r[2]/a[i][4]-1),pauseHigh:high,pauseLow:low});
  }
  return hits;
}
function ema(a,n,i){
  if(i<n-1)return null;
  let v=0;
  for(let j=0;j<n;j++)v+=a[j][4];
  v/=n;
  for(let j=n;j<=i;j++)v+=(a[j][4]-v)*2/(n+1);
  return v;
}
// Wilder's RSI, seeded from 14 actual close-to-close changes.
function rsi(a,i){
  if(i<14)return null;
  let up=0,down=0;
  for(let j=1;j<=i;j++){
    const d=a[j][4]-a[j-1][4];
    if(j<=14){up+=Math.max(d,0);down+=Math.max(-d,0)}
    else{up=up*13/14+Math.max(d,0);down=down*13/14+Math.max(-d,0)}
  }
  return up+down?100*up/(up+down):null;
}
const buckets=new Map();
function week(date){
  if(!buckets.has(date))buckets.set(date,Math.floor((Date.parse(date)/day+3)/7));
  return buckets.get(date);
}

function previousPivot(a, i) {
  const prior = week(a[i][0]) - 1;
  while (i >= 0 && week(a[i][0]) > prior) i--;
  if (i < 0 || week(a[i][0]) !== prior) return null;
  let high = 0, low = Infinity;
  const close = a[i][4];
  for (; i >= 0 && week(a[i][0]) === prior; i--) {
    high = Math.max(high, a[i][2]);
    low = Math.min(low, a[i][3]);
  }
  return (high + low + close) / 3;
}

// Inputs are a validated continuous prefix. Compute indicators once, only
// after the widest volume comparison has found a possible rally.
function signals(a, i) {
  const rallies = pauses(a, i, .6);
  if (!rallies.length) return null;
  const close = a[i][4], pivot = previousPivot(a, i);
  if (!finite(pivot) || close <= pivot) return null;
  let sum = 0;
  for (let k = i - 8; k <= i; k++) sum += a[k][5];
  const ratio = Math.round(90 * a[i][5] / sum) / 10;
  const strength = rsi(a, i);
  if (ratio > 1.5 || !finite(strength) || Math.round(strength) < 55) return null;
  const averages = [10, 20, 50, 200].map(n => ema(a, n, i));
  if (!averages.every(v => finite(v) && close > v)) return null;
  const at = limit => {
    // Each variation may have a different most recent qualifying rally.
    const event = rallies.find(r => a[i - 1][5] < limit * a[i - r.age][5] &&
                                   a[i][5] < limit * a[i - r.age][5]);
    return event && { ...event, close, pivot, ratio, rsi: Math.round(strength), averages };
  };
  return { base: at(.5), dry40: at(.4), dry60: at(.6) };
}

function isPro(signal, rs) {
  return finite(rs) && rs >= 80 && finite(signal.multiple) &&
    signal.multiple + eps >= 1.5 && signal.range <= 6 + eps;
}

function ranks(pool){
  pool.sort((a,b)=>a.raw-b.raw);
  if(pool.length<2)return;
  for(let i=0;i<pool.length;){
    let j=i+1;
    while(j<pool.length&&pool[i].raw===pool[j].raw)j++;
    for(let k=i;k<j;k++)pool[k].rs=Math.round(1+98*(i+j-1)/2/(pool.length-1));
    i=j;
  }
}

function outcome(row,dates,idx,h,signal){
  if(idx+h>=dates.length)return 'pending';
  const {a,k}=row;
  const entry=a[k+1]?.[1];
  let high=entry,low=entry,cross=0,failed=false;
  const level=Math.max(signal.high,signal.pauseHigh);
  for(let n=1;n<=h;n++){
    const b=a[k+n];
    if(b?.[0]!==dates[idx+n]||!valid(b)||((n===1||n===h)&&b[2]===b[3]))return 'missing';
    high=Math.max(high,b[2]);low=Math.min(low,b[3]);
    if(!cross&&b[4]>level)cross=n;
    if(cross&&n<=cross+5&&b[4]<level)failed=true;
  }
  return {net:100*(a[k+h][4]/entry-1)-fee,mfe:100*(high/entry-1),mae:100*(low/entry-1),
    confirmed:cross>0&&cross+5<=h,failed};
}
function summarize(points,dates,h){
  const days=new Set();
  let n=0,missing=0,pending=0,overlap=0,wins=0,net=0,mfe=0,mae=0,breaks=0,failures=0;
  const reached=targets.map(()=>0),next=new Map();
  for(const p of points){
    // Decline repeats until the planned exit, even if the eventual quote is missing.
    if((next.get(p.row.s)??0)>p.idx){overlap++;continue}
    next.set(p.row.s,p.idx+h);
    const o=outcome(p.row,dates,p.idx,h,p.signal);
    if(o==='pending'){pending++;continue}
    if(o==='missing'){missing++;continue}
    days.add(p.idx);n++;wins+=+(o.net>0);net+=o.net;mfe+=o.mfe;mae+=o.mae;
    if(o.confirmed){breaks++;failures+=+o.failed}
    targets.forEach((v,i)=>{if(o.mfe+1e-8>=v)reached[i]++});
  }
  return {h,n,days:days.size,missing,pending,overlap,win:rate(wins,n),net:round(net/n),mfe:round(mfe/n),mae:round(mae/n),
    hits:reached.map(v=>rate(v,n)),breaks,failures,failed:rate(failures,breaks)};
}

function build({ series, active, latest, version, membership = new Map(), breadth = [] }) {
  // The union catches a missing session even when the longest stock series has gaps.
  const stocks = active.filter(x => !x.stale && !x.excluded && !x.unverifiedBridge &&
    x.adjustmentStatus !== 'unresolved' && series[x.symbol]?.at(-1)?.[0] === latest);
  const sessions = new Set();
  for (const { symbol } of stocks) for (const bar of series[symbol]) sessions.add(bar[0]);
  const dates = [...sessions].sort();
  assert(dates.at(-1) === latest && dates.length >= 200, '3BO needs aligned EOD history');
  const index = new Map(dates.map((d, i) => [d, i]));
  const regimes = new Map(breadth.map(x => [x.date, x.breadthRegimeStance]));
  const days = dates.slice(Math.max(199, dates.length - 126)).map(d => ({
    d, idx: index.get(d), eligible: 0, pool: [], candidates: [], stance: regimes.get(d) || 'Unknown'
  }));
  const lookup = new Map(days.map(d => [d.d, d]));
  for (const { symbol: s } of stocks) {
    const a = series[s];
    let start = 0;
    for (let k = 0; k < a.length; k++) {
      const b = a[k];
      if (!valid(b)) { start = k + 1; continue; }
      if (k && index.get(b[0]) !== index.get(a[k - 1][0]) + 1) start = k;
      const d = lookup.get(b[0]), i = k - start;
      if (!d || i < 199 || (d.d !== latest && membership.get(d.d)?.has(s) === false)) continue;
      d.eligible++;
      const row = { s, a, k, rs: null };
      if (i >= 252) {
        const ret = n => b[4] / a[k - n][4] - 1;
        row.raw = .5 * ret(63) + .3 * ret(126) + .2 * ret(252);
        d.pool.push(row);
      }
      const matches = signals(start ? a.slice(start, k + 1) : a, i);
      if (matches) d.candidates.push({ row, matches });
    }
  }
  const buckets = { base: [], pro: [], dry40: [], dry60: [] };
  const rows = [];
  for (const d of days) {
    ranks(d.pool);
    for (const { row, matches } of d.candidates) {
      const { base } = matches;
      for (const [key, signal] of Object.entries(matches)) {
        if (signal) buckets[key].push({ row, idx: d.idx, signal, stance: d.stance });
      }
      if (!base) continue;
      const pro = isPro(base, row.rs);
      if (pro) buckets.pro.push({ row, idx: d.idx, signal: base });
      if (d.d === latest) rows.push({ symbol: row.s, rs: row.rs, pro, ...base });
    }
  }
  assert.equal(new Set(rows.map(r => r.symbol)).size, rows.length, 'Duplicate 3BO stock');
  rows.sort((a, b) => Number(b.pro) - Number(a.pro) || (b.rs || 0) - (a.rs || 0) || a.symbol.localeCompare(b.symbol));
  const results = Object.fromEntries(Object.entries(buckets).map(([key, points]) =>
    [key, horizons.map(h => summarize(points, dates, h))]));
  // Select non-overlapping observations before grouping, even across changes in breadth.
  const groups = new Map(), next = new Map();
  for (const p of buckets.base) {
    if ((next.get(p.row.s) ?? 0) > p.idx) continue;
    next.set(p.row.s, p.idx + 20);
    if (!groups.has(p.stance)) groups.set(p.stance, []);
    groups.get(p.stance).push(p);
  }
  const byBreadth = [...groups].map(([label, points]) => [label, summarize(points, dates, 20)]);
  return { schema: 't1-3bo-v1', latest, version, eligible: days.at(-1).eligible, rows,
    research: { from: days[0].d, days: days.length, fee, results, byBreadth,
      archived: days.filter(x => membership.has(x.d)).length } };
}

module.exports = { build };
