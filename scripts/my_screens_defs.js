// The active clauses, in filter order. Numbers are literals, never lookbacks.
(function (root) {
  'use strict';
  const bar = (field, frame = 'D', ago = 0) => ({ fn: 'bar', field, frame, ago });
  const study = (fn, n, field = 'close', frame = 'D', ago = 0) => ({ fn, n, field, frame, ago });
  const ema = (n, frame = 'D') => study('ema', n, 'close', frame);
  const wma = (n, frame = 'D', ago = 0) => study('wma', n, 'close', frame, ago);
  const rsi = (frame, ago = 0) => study('rsi', 14, 'close', frame, ago);
  const op = (fn, a, b) => ({ fn, a, b });
  const add = (x, y) => op('+', x, y);
  const mul = (x, y) => op('*', x, y);
  const div = (x, y) => op('/', x, y);
  const change = prior => mul(div(op('-', bar('close'), prior), prior), 100);
  const count = (n, rule) => ({ fn: 'count', n, rule });
  const cmp = (a, test, b) => ({ a, test, b });
  const group = (test, ...children) => ({ test, children });
  const open = bar('open'), high = bar('high'), low = bar('low'), close = bar('close'), volume = bar('volume');
  const cap = { fn: 'metric', field: 'cap' }, roce = { fn: 'metric', field: 'roce' };
  const ratio = div(open, close);
  function screen(id, title, slug, universe, rules, needs = '') {
    const children = rules.map((rule, i) => ({ ...rule, id: id + '.' + (i + 1) }));
    return { id, title, url: 'https://chartink.com/screener/' + slug, universe, needs, ...group('all', ...children) };
  }
  const multiFrame = (frame, minRoce) => [
    ...['Q', 'M', 'W', 'D'].map(t => cmp(close, '>', ema(20, t))),
    cmp(study('adx', 8, 'close', frame), '>', 25),
    cmp(rsi(frame), '>', 60),
    cmp(bar('volume', frame), '>', 1000000),
    cmp(volume, '>', 100000),
    cmp(roce, '>', minRoce),
    cmp(close, '>', bar('high', 'Y', 5)),
  ];

  const screens = [
    screen('S1', 'Monthly Momentum', 'copy-jxmodi-elevate-new-age-investment-system-enais-107', 'nifty500', [
      cmp(rsi('M', 2), '<', 56),
      cmp(rsi('M'), '>', 60),
      cmp(rsi('D'), '>', 45),
      cmp(close, '>=', { fn: 'custom', field: 'Camarilla H3', frame: 'M', ago: 1 }),
      cmp(rsi('M'), '<', 65),
    ], 'Custom Camarilla H3 formula needed'),
    screen('S2', 'Retest', 'claude-retest', 'eq', [
      cmp(close, '>', ema(200)),
      cmp(close, '>', ema(50)),
      cmp(close, '>=', mul(ema(21), 0.97)),
      cmp(close, '<=', mul(ema(21), 1.05)),
      cmp(close, '>', mul(op('greatest', high, 60), 0.85)),
      cmp(volume, '<', study('sma', 20, 'volume')),
      cmp(cap, '>', 500),
      cmp(count(90, cmp(volume, '>', mul(study('sma', 90, 'volume'), 2))), '>=', 1),
      cmp(count(180, cmp(change(bar('close', 'D', 1)), '>=', 10)), '>=', 1),
      cmp(close, '>=', mul(study('max', 1250, 'high'), 0.70)),
    ]),
    screen('S3', 'F&O Multi-Timeframe', 'copy-copy-chartbank-fno-9', 'futures', multiFrame('W', 10)),
    screen('S4', 'Long Term', 'copy-chartbank-long-term-stocks-18', 'eq', multiFrame('M', 20)),
    screen('S5', 'Trend + ATR Contraction', 'copy-vcp-stockexploder-1313', 'eq', [
      cmp(study('atr', 14), '<', study('atr', 14, 'close', 'D', 10)),
      cmp(div(study('atr', 14), close), '<', 0.08),
      cmp(close, '>', mul(study('max', 52, 'close', 'W'), 0.75)),
      cmp(ema(50), '>', ema(150)),
      cmp(ema(150), '>', ema(200)),
      cmp(close, '>', ema(50)),
      cmp(close, '>', 10),
      cmp(mul(close, volume), '>', 1000000),
    ]),
    screen('S6', 'WMA Stack', 'copy-rb-stockexploder-2840', 'eq', [
      cmp(wma(1), '>', add(wma(2, 'M'), 1)),
      cmp(wma(2, 'M'), '>', add(wma(4, 'M'), 2)),
      cmp(wma(1), '>', add(wma(6, 'W'), 2)),
      cmp(wma(6, 'W'), '>', add(wma(12, 'W'), 2)),
      cmp(wma(1), '>', add(wma(12, 'D', 4), 2)),
      cmp(wma(1), '>', add(wma(20, 'D', 2), 2)),
      cmp(close, '>', 25),
      cmp(close, '<=', 500),
      cmp(bar('volume', 'W'), '>', 85000),
    ]),
    screen('S7', 'Trend Doji', 'copy-best-friend-doji-by-ruthless-59', 'eq', [
      cmp(volume, '>', 200000),
      cmp(high, '>', close),
      cmp(low, '<', close),
      cmp(close, '>', study('sma', 20)),
      group('any', cmp(ratio, 'crossed above', 1), cmp(ratio, 'crossed below', 1), cmp(open, '=', close)),
      cmp(ratio, '>', 0.99),
      cmp(div(close, open), '>', 0.99),
      cmp(close, '>=', 20),
      cmp(cap, '>=', 500),
      cmp(close, '>', ema(200)),
      cmp(change(bar('close', 'W', 20)), '>', 25),
    ]),
    screen('S8', 'IPO Inside Week', 'copy-ipo-ib-57', 'eq', [
      cmp(close, '>', 20),
      cmp(study('ema', 20, 'volume'), '>', 50000),
      group('none', cmp({ ...bar('close', 'D', 60), checkListing: true }, '>', 0)),
      cmp(bar('high', 'W'), '<', mul(bar('high', 'W', 1), 1.01)),
      cmp(bar('low', 'W'), '>', mul(bar('low', 'W', 1), 0.99)),
      cmp(cap, '>', 100),
    ]),
    screen('S9', 'Near 52-Week High', 'copy-52-week-high-14102283', 'eq', [
      cmp(cap, '>=', 500),
      cmp(close, '>=', mul(study('max', 252, 'high'), 0.75)),
      cmp(close, '>=', ema(50)),
      cmp(close, '>=', ema(200)),
      cmp(volume, '>', 100000),
      cmp(close, '>=', 40),
    ]),
  ];
  if (typeof module === 'object' && module.exports) module.exports = screens;
  else root.BCMyScreens = screens;
})(globalThis);
