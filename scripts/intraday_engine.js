/* T1 cash-equity pivot screens. Dates are IST session dates. Candle times are minutes
 * from midnight IST, with input timestamps at the open and output times at the close. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.T1Intraday = api;
})(globalThis, () => {
  'use strict';
  const OPEN = 555, CLOSE = 930, MIN = 60000, DAY = MIN * 1440;
  const SCHEMA = 't1-intraday-v1';
  const validSymbol = s => typeof s === 'string' && /^[A-Z0-9][A-Z0-9&_.-]{0,39}$/.test(s) && !s.includes('NSETEST');
  const iso = ms => new Date(ms).toISOString().slice(0, 10);
  const session = ms => iso(ms + 330 * MIN);
  const midnight = date => Date.parse(date + 'T00:00:00+05:30');
  // Compare rupee levels at sub-paisa precision. Suppress binary roundoff at
  // strict equality without rounding the actual trigger to a display tick.
  const price = x => Math.round(x*1e8)/1e8;
  const positive = n => Number.isFinite(n) && n > 0;
  const validBar = ([o,h,l,c]) => [o,h,l,c].every(positive) && h >= Math.max(o,c) && l <= Math.min(o,c);
  const hhmm = t => [Math.floor(t/60), t%60].map(v => String(v).padStart(2,'0')).join(':');
  const shift = (d,n) => iso(Date.parse(d) + n*DAY);
  function tradingDay(d, rules) {
    const special = rules.special_trading_sessions?.find(s => s.date === d);
    if (special) return special.is_regular_session === true;
    const weekday = new Date(d).getUTCDay();
    return weekday > 0 && weekday < 6 && !rules['trading_holidays_' + d.slice(0,4)]?.includes(d);
  }
  function nextSession(d, rules) {
    do { d = shift(d,1); } while (!tradingDay(d, rules));
    return d;
  }

  // Choose *completed* periods using market-wide dates, never a rolling 5 or 20 bars.
  function periods(date, dates) {
    const monday = shift(date, -((new Date(date).getUTCDay() + 6) % 7));
    const prevMonth = shift(date.slice(0,7) + '-01', -1).slice(0,7);
    const startWeek = shift(monday, -7);
    const prior = dates.filter(d => d < date);
    const month = prior.filter(d => d.startsWith(prevMonth));
    const week = prior.filter(d => d >= startWeek && d < monday);
    if (!week.length || !month.length || prior[0] >= prevMonth + '-01') return null;
    return {day:prior.at(-1), month, week};
  }

  function reference(daily, p) {
    if (!p) return null;
    const bars = new Map(daily.map(r => [r[0], r]));
    const previous = bars.get(p.day);
    function hlc(dates) {
      const a = dates.map(d => bars.get(d));
      if (a.some(b => !b || !validBar(b.slice(1)))) return null;
      return [Math.max(...a.map(b=>b[2])), Math.min(...a.map(b=>b[3])), a.at(-1)[4]];
    }
    const m = hlc(p.month), w = hlc(p.week);
    if (!previous || !validBar(previous.slice(1)) || !m || !w) return null;
    const [, ,h,l,c] = previous;
    const pivot = (m[0]+m[1]+m[2])/3;
    return {
      h, l, c, r1: price(2*pivot-m[1]), s1: price(2*pivot-m[0]),
      h4: price(c + .55*(h-l)), l4: price(c - .55*(h-l)), weekH4: price(w[2] + .55*(w[0]-w[1])),
      // The short screenshot explicitly adds the high and low in BOTH brackets.
      daySum: price(c + .55*(h+l)), weekSum: price(w[2] + .55*(w[0]+w[1]))
    };
  }

  function buildLevels(histories, eligible, latest, version, rules) {
    const byDay = new Map();
    for (const symbol of eligible) {
      for (const [date] of histories[symbol].slice(-80)) byDay.set(date, (byDay.get(date)||0) + 1);
    }
    const dates = [...byDay].filter(([,n])=>n >= eligible.length/2).map(([d])=>d).sort();
    const sessions = {};
    for (const date of [latest, nextSession(latest, rules)]) {
      const p = periods(date, dates);
      if (!p || nextSession(p.day,rules) !== date) continue;
      const rows = {};
      for (const sym of eligible) {
        const levels = reference(histories[sym].slice(-80), p);
        if (levels) rows[sym] = levels;
      }
      sessions[date] = {previous:p.day, month:p.month[0].slice(0,7), week:[p.week[0], p.week.at(-1)], rows};
    }
    return {schema:'t1-intraday-levels-v1', latest, version, sessions};
  }

  // A missing minute invalidates its bucket. Do not fill gaps, synthesize a
  // 3-minute bar from 5-minute prices, or confirm a still-forming provider bar.
  function aggregate(minutes, width, cutoff) {
    const bars = [];
    for (let t=OPEN; t+width<=Math.min(cutoff,CLOSE); t+=width) {
      const a = Array.from({length:width}, (_,i)=>minutes.get(t+i));
      if (a.some(r => !r || !validBar(r))) continue;
      bars.push({t:t+width, o:a[0][0], h:Math.max(...a.map(r=>r[1])),
        l:Math.min(...a.map(r=>r[2])), c:a.at(-1)[3]});
    }
    return bars;
  }

  // Wilder ATR. A discontinuity resets the warm-up instead of joining
  // observations across an unknown high/low.
  function supertrend(bars, length, factor) {
    let prev, upper, lower, atr, sum=0, count=0, up=false;
    return bars.map(bar=>{
      if (prev && bar.t !== prev.t+3) {
        prev = undefined; atr = undefined; count=0; sum=0; up=false;
      }
      const tr = prev ? Math.max(bar.h-bar.l, Math.abs(bar.h-prev.c), Math.abs(bar.l-prev.c)) : bar.h-bar.l;
      count++;
      if (count<=length) sum += tr;
      if (count<length) { prev=bar; return null; }
      atr = count===length ? sum/length : (atr*(length-1)+tr)/length;
      const mid=(bar.h+bar.l)/2, u=mid+factor*atr, l=mid-factor*atr;
      if (count===length || u<upper || prev.c>upper) upper=u;
      if (count===length || l>lower || prev.c<lower) lower=l;
      if (count>length) up=up ? bar.c>=lower : bar.c>upper;
      prev=bar;
      return {value:up?lower:upper, up};
    });
  }

  const wave = t => (t>=570 && t<=645) ? 1 : (t>=765 && t<=885) ? 2 : 0;
  const openLevel = (r, open) => price(2*((r.h+r.l+2*open)/4)-r.l);
  // The running daily close is sampled at the same completed bar as the scan.
  // One fixed monthly pivot is used on both sides of the cross, even at month turn.
  function checks(mode,r,open,bar) {
    const {c,t,prev} = bar;
    if (mode==='wave') return [
      ['3m cross above R1',positive(prev) && prev<=r.r1 && c>r.r1],
      ['R1 > previous high or close',r.r1>r.h || r.r1>r.c],
      ['Inside an IST window',!!wave(t)]
    ];
    const bull = mode==='bull', level = openLevel(r,open);
    return bull ? [
      ['Previous close ≤ R1',r.c<=r.r1], ['Running close > R1',c>r.r1],
      ['5m close ≥ H4',c>=r.h4], ['5m close ≥ open level',c>=level],
      ['Running close > daily H4',c>r.h4], ['Running close > weekly H4',c>r.weekH4]
    ] : [
      ['Previous close ≥ S1',r.c>=r.s1], ['Running close < S1',c<r.s1],
      ['5m close ≤ L4',c<=r.l4], ['5m close ≤ open level',c<=level],
      ['Running close < daily sum level',c<r.daySum], ['Running close < weekly sum level',c<r.weekSum]
    ];
  }
  function scan(minutes, cutoff, r, warmup=[]) {
    const open = minutes.get(OPEN)?.[0];
    if (!positive(open)) return null;
    const five=aggregate(minutes,5,cutoff), three=aggregate(minutes,3,cutoff);
    if (!five.length && !three.length) return null;
    const result = {open, five:null, three:null, bull:null, bear:null, wave:null,
      counts:[five.length,three.length]};
    for (const {t,c} of five) {
      result.five={t,c};
      for (const key of ['bull','bear']) {
        if (checks(key,r,open,{t,c}).every(([,ok])=>ok)) {
          result[key]={first:result[key]?.first ?? t,t,c};
        }
      }
    }
    // Only the previous session's completed 3m candles warm up the ATR.
    // Align the last prior close with 09:15 for the overnight true range.
    const tape = warmup.map(b=>({...b,t:b.t-CLOSE+OPEN})).concat(three);
    const st13=supertrend(tape,13,2.7).slice(warmup.length);
    const st15=supertrend(tape,15,3).slice(warmup.length);
    three.forEach(({t,c},i)=>{
      const prev = three[i-1]?.t===t-3 ? three[i-1].c : null;
      const point={t,c,prev,st13:st13[i],st15:st15[i]};
      result.three=point;
      if (prev!==null && checks('wave',r,open,point).every(([,ok])=>ok)) {
        result.wave={...point,first:result.wave?.first ?? t};
      }
    });
    return result;
  }

  // Group validity by candle end, not download time. Session results are
  // deliberately distinct from the subset confirmed on the latest closed bar.
  function status(date,t,width,now) {
    const elapsed=(now-midnight(date))/MIN;
    if (!Number.isInteger(t) || t<OPEN+width || t>CLOSE || (t-OPEN)%width || elapsed<t) return 'Invalid';
    if (elapsed>=CLOSE) return 'Historical';
    if (elapsed-t>=width) return 'Stale';
    return 'Delayed';
  }
  return {OPEN,CLOSE,MIN,SCHEMA,validSymbol,validBar,midnight,hhmm,session,tradingDay,
    nextSession,periods,reference,buildLevels,aggregate,supertrend,openLevel,wave,checks,scan,status};
});
