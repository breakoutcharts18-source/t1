// Pure evaluation shared by the browser worker and offline parity tests.
(function (root) {
  'use strict';
  const fields = { open: 1, high: 2, low: 3, close: 4, volume: 5 };
  const frames = { D: 'day', W: 'week', M: 'month', Q: 'quarter', Y: 'year' };
  const finite = Number.isFinite;
  const arithmetic = {
    '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b,
    '/': (a, b) => b === 0 ? NaN : a / b, greatest: Math.max,
  };
  const comparisons = {
    '>': (a, b) => a > b, '<': (a, b) => a < b, '>=': (a, b) => a >= b,
    '<=': (a, b) => a <= b, '=': (a, b) => a === b,
    'crossed above': (a, b, p, q) => a > b && p <= q,
    'crossed below': (a, b, p, q) => a < b && p >= q,
  };
  const groups = { all: 'All', any: 'Any one', none: 'Fails all' };
  function period(d, frame) {
    switch (frame) {
      case 'D': return d;
      case 'W': return Math.floor((Date.parse(d) / 86400000 + 3) / 7); // Monday
      case 'M': return d.slice(0, 7);
      case 'Q': return d.slice(0, 4) + '-' + Math.ceil(+d.slice(5, 7) / 3);
      case 'Y': return d.slice(0, 4);
      default: throw Error('Unknown timeframe ' + frame);
    }
  }
  function candles(rows, frame) {
    if (frame === 'D') return rows;
    const out = [];
    let previous, bar;
    for (const [date, o, h, l, c, v] of rows) {
      const key = period(date, frame);
      if (key !== previous) {
        previous = key;
        out.push(bar = [date, o, h, l, c, v]);
      } else {
        bar[0] = date;
        bar[2] = Math.max(bar[2], h);
        bar[3] = Math.min(bar[3], l);
        bar[4] = c;
        bar[5] += v;
      }
    }
    return out;
  }

  // Wilder seeds the first n changes with their arithmetic mean.
  function wilders(rows, end, n, fn) {
    if (end < n || (fn === 'adx' && end < 2 * n - 1)) return NaN;
    let up = 0, down = 0, tr = 0, adx = 0;
    const smooth = (avg, x, i) => i <= n ? avg + x / n : avg + (x - avg) / n;
    for (let i = 1; i <= end; i++) {
      const a = rows[i], b = rows[i - 1];
      if (fn === 'rsi') {
        const change = a[4] - b[4];
        up = smooth(up, Math.max(0, change), i);
        down = smooth(down, Math.max(0, -change), i);
      } else {
        tr = smooth(tr, Math.max(a[2] - a[3], Math.abs(a[2] - b[4]), Math.abs(a[3] - b[4])), i);
        if (fn === 'atr') continue;
        const plus = a[2] - b[2], minus = b[3] - a[3];
        up = smooth(up, plus > minus && plus > 0 ? plus : 0, i);
        down = smooth(down, minus > plus && minus > 0 ? minus : 0, i);
        if (i >= n) {
          // The shared smoothed true range cancels in DX.
          const dx = tr && up + down ? 100 * Math.abs(up - down) / (up + down) : 0;
          adx = smooth(adx, dx, i - n + 1);
        }
      }
    }
    if (fn === 'atr') return tr;
    if (fn === 'adx') return adx;
    return up + down ? 100 * up / (up + down) : 50;
  }

  function indicator(rows, end, fn, n, field) {
    if (!Object.hasOwn(fields, field) || !Number.isInteger(n) || n < 1) throw Error('Invalid indicator arguments');
    const col = fields[field];
    if (['rsi', 'atr', 'adx'].includes(fn)) return wilders(rows, end, n, fn);
    if (!['sma', 'ema', 'wma', 'max'].includes(fn)) throw Error('Unknown function ' + fn);
    if (end < n - 1) return NaN;
    const start = fn === 'ema' ? 0 : end + 1 - n;
    let result = fn === 'max' ? -Infinity : 0;
    for (let i = 0; i < n; i++) {
      const value = rows[start + i][col];
      if (fn === 'max') result = Math.max(result, value);
      else result += value * (fn === 'wma' ? i + 1 : 1);
    }
    if (fn === 'max') return result;
    if (fn === 'wma') return result / (n * (n + 1) / 2);
    result /= n;
    if (fn === 'ema') {
      const k = 2 / (n + 1);
      for (let i = n; i <= end; i++) result += k * (rows[i][col] - result);
    }
    return result;
  }

  // Dates are the actual session endpoints, including for partial calendar bars.
  function evaluate(screen, input) {
    const { daily, olderMonths = [], metrics = {}, sessions = [], listingDate, renamed } = input;
    const cache = { D: daily };
    function series(frame) {
      if (!Object.hasOwn(frames, frame)) throw Error('Unknown timeframe ' + frame);
      if (!cache[frame]) {
        if (frame === 'M') cache.M = olderMonths.concat(candles(daily, 'M'));
        else cache[frame] = candles(frame === 'W' ? daily : series('M'), frame);
      }
      return cache[frame];
    }
    function record(trace, from, to = from) {
      if (!from) return;
      if (!trace.from || trace.from > from) trace.from = from;
      if (!trace.to || trace.to < to) trace.to = to;
    }
    function missing(trace, reason) {
      trace.reason ||= reason;
      return NaN;
    }
    function value(x, offset, trace) {
      if (finite(x)) return x;
      const { fn, frame, n, field, ago } = x;
      if (Object.hasOwn(arithmetic, fn)) {
        return arithmetic[fn](value(x.a, offset, trace), value(x.b, offset, trace));
      }
      if (fn === 'metric') {
        if (!['cap', 'roce'].includes(field)) throw Error('Unknown metric ' + field);
        record(trace, metrics.date);
        return finite(metrics[field]) ? metrics[field] : missing(trace, field === 'cap' ? 'Market cap unavailable' : 'ROCE unavailable');
      }
      if (fn === 'count') {
        if (!Number.isInteger(n) || n < 1 || !Object.hasOwn(comparisons, x.rule.test)) throw Error('Invalid Count');
        let hits = 0;
        for (let i = 0; i < n; i++) {
          const a = value(x.rule.a, offset + i, trace), b = value(x.rule.b, offset + i, trace);
          if (!finite(a) || !finite(b)) return missing(trace, 'Incomplete count window');
          if (comparisons[x.rule.test](a, b)) hits++;
        }
        return hits;
      }
      if (!Number.isInteger(ago) || ago < 0) throw Error('Invalid candle offset');
      const rows = series(frame);
      let end = rows.length - 1 - offset - ago;
      if (frame === 'Y' && rows.length) {
        const year = +rows.at(-1)[0].slice(0, 4) - ago - offset;
        end = rows.findIndex(r => +r[0].slice(0, 4) === year);
      }
      const row = rows[end];
      if (fn === 'custom') {
        if (field !== 'Camarilla H3') throw Error('Unknown custom indicator ' + field);
        record(trace, row?.[0]);
        const reading = input.custom?.[field]?.[row?.[0]];
        return finite(reading) ? reading : missing(trace, 'Custom Camarilla H3 formula needed');
      }
      if (fn === 'bar') {
        if (!Object.hasOwn(fields, field)) throw Error('Unknown field ' + field);
        if (row) {
          record(trace, row[0]);
          return row[fields[field]];
        }
        // Only confirmed pre-listing absence can make a missing candle fail.
        // Truncated history, renamed tickers and suspensions stay indeterminate.
        if (x.checkListing) {
          const cutoff = sessions.at(-1 - ago), first = daily[0]?.[0];
          if (!renamed && cutoff && listingDate > cutoff && listingDate === first &&
              sessions.at(-1) === daily.at(-1)?.[0] && daily.every((r, i) => r[0] === sessions.at(i - daily.length))) {
            record(trace, cutoff, first);
            trace.absent = true;
            return missing(trace, 'Before verified listing on ' + first);
          }
          return missing(trace, 'Cannot confirm a new, continuously traded listing');
        }
        trace.historyNeeded = true;
        return missing(trace, 'Need ' + ago + ' prior ' + frames[frame] + 's');
      }
      const result = indicator(rows, end, fn, n, field);
      const first = ['sma', 'wma', 'max'].includes(fn) ? end + 1 - n : 0;
      if (row) record(trace, rows[Math.max(first, 0)]?.[0], row[0]);
      if (!finite(result)) trace.historyNeeded = true;
      return finite(result) ? result : missing(trace, 'Insufficient ' + frame + ' history for ' + fn.toUpperCase() + '(' + n + ')');
    }
    function test(rule, id) {
      if (Object.hasOwn(groups, rule.test)) {
        if (!rule.children?.length) throw Error('Empty group');
        const children = rule.children.map((r, i) => test(r, r.id || id + '.' + (i + 1)));
        const has = status => children.some(c => c.status === status);
        const any = rule.test === 'any', none = rule.test === 'none';
        const status = has(any || none ? 'pass' : 'fail') ? (any ? 'pass' : 'fail')
          : has('insufficient') ? 'insufficient' : any ? 'fail' : 'pass';
        return { id, status, children };
      }
      if (!Object.hasOwn(comparisons, rule.test)) throw Error('Unknown comparison ' + rule.test);
      const left = {}, right = {};
      left.value = value(rule.a, 0, left);
      right.value = value(rule.b, 0, right);
      const cross = rule.test.startsWith('crossed');
      if (cross) {
        left.previous = value(rule.a, 1, left);
        right.previous = value(rule.b, 1, right);
      }
      const args = [left.value, right.value];
      if (cross) args.push(left.previous, right.previous);
      const status = args.every(finite) ? (comparisons[rule.test](...args) ? 'pass' : 'fail')
        : left.absent && finite(right.value) ? 'fail' : 'insufficient';
      return { id, status, left, right };
    }
    return test(screen, screen.id);
  }

  // Render directly from the clause tree so the displayed thresholds cannot drift.
  function describe(x) {
    if (finite(x)) return String(x);
    if (Object.hasOwn(groups, x.test)) return groups[x.test] + ' (' + x.children.map(describe).join(' | ') + ')';
    if (Object.hasOwn(comparisons, x.test)) return describe(x.a) + ' ' + x.test + ' ' + describe(x.b);
    if (x.fn === 'count') return 'Count(' + x.n + ', ' + describe(x.rule) + ')';
    if (x.fn === 'greatest') return 'Greatest(' + describe(x.a) + ', ' + describe(x.b) + ')';
    if (Object.hasOwn(arithmetic, x.fn)) return '(' + describe(x.a) + ' ' + x.fn + ' ' + describe(x.b) + ')';
    if (x.fn === 'metric') return x.field === 'cap' ? 'Market cap (₹ cr)' : 'Yearly ROCE (%)';
    const offset = x.ago ? x.ago + ' ' + frames[x.frame] + (x.ago > 1 ? 's' : '') + ' ago ' : x.frame + ' ';
    if (['bar', 'custom'].includes(x.fn)) return offset + x.field;
    const field = ['rsi', 'adx', 'atr'].includes(x.fn) ? '' : x.field + ', ';
    return offset + x.fn.toUpperCase() + '(' + field + x.n + ')';
  }
  const api = { candles, indicator, evaluate, describe };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BCMyScreensEngine = api;
})(globalThis);
