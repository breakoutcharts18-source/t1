/**
 * T1 V5.8 — Unified Signal Event Contract (`t1-signal-event-v1`)
 *
 * Read-only normalization & validation layer covering ALL T1 screeners:
 * 3BO, 3BO Pro, Three Patti Pro, VCP, Swing Lab, Alpha Lab, and Intraday R1/S1/Wave.
 *
 * Safeguards:
 *   - Deterministic SHA-256 immutable signalId
 *   - NEVER fabricates stopRef/targetRef for screeners that do not emit them (strict null)
 *   - Rejects any private portfolio fields (qty, quantity, capital, balance, pnl, accountId)
 *   - Rejects stale/replay signals presented as live alerts
 *   - Enforces honest freshness enum: verified_realtime | delayed | eod | stale | unavailable
 */
import crypto from 'node:crypto';

export const SIGNAL_SCHEMA = 't1-signal-event-v1';
export const SCREENER_IDS = new Set([
  '3BO',
  '3BO_PRO',
  'THREE_PATTI_PRO',
  'VCP',
  'SWING_LAB',
  'ALPHA_LAB',
  'INTRADAY_R1_BULL',
  'INTRADAY_S1_BEAR',
  'INTRADAY_R1_WAVE',
]);
const FRESHNESS = new Set(['verified_realtime', 'delayed', 'eod', 'stale', 'unavailable']);
const DELIVERY_STATUS = new Set(['not_eligible', 'queued', 'sent', 'unknown', 'rejected', 'suppressed_replay', 'suppressed_closed', 'suppressed_stale']);
const FORBIDDEN_PRIVATE_KEYS = new Set(['qty', 'quantity', 'shares', 'capital', 'balance', 'equity', 'pnl', 'netPnl', 'accountId', 'brokerToken', 'chatId']);
const SYMBOL_RE = /^[A-Z0-9][A-Z0-9&_.-]{0,39}$/;
const ISIN_RE = /^IN[A-Z0-9]{10}$/;

function posOrNull(v) {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

export function computeSignalId({ screenerId, symbol, signalType, exchangeObservedAt, configVersion }) {
  const key = [screenerId, symbol, signalType, String(exchangeObservedAt || '').slice(0, 19), configVersion || 'v1'].join('|');
  return 'sig_' + crypto.createHash('sha256').update(key).digest('hex').slice(0, 20);
}

export function createSignalEvent(input = {}) {
  const symbol = String(input.symbol || '').trim().toUpperCase();
  const screenerId = String(input.screenerId || '').trim().toUpperCase();
  const signalType = String(input.signalType || 'SETUP').trim().toUpperCase();
  const configVersion = String(input.configVersion || 'v1').trim();
  const mode = input.mode === 'live' ? 'live' : 'replay';
  const freshness = FRESHNESS.has(input.dataFreshness) ? input.dataFreshness : 'unavailable';

  let deliveryStatus = DELIVERY_STATUS.has(input.deliveryStatus) ? input.deliveryStatus : 'not_eligible';
  if (mode === 'replay' && deliveryStatus === 'queued') deliveryStatus = 'suppressed_replay';
  if (freshness === 'stale' && deliveryStatus === 'queued') deliveryStatus = 'suppressed_stale';

  const ev = {
    schema: SIGNAL_SCHEMA,
    signalId: input.signalId || computeSignalId({ screenerId, symbol, signalType, exchangeObservedAt: input.exchangeObservedAt, configVersion }),
    symbol,
    isin: typeof input.isin === 'string' && ISIN_RE.test(input.isin) ? input.isin : null,
    screenerId,
    signalType,
    exchangeObservedAt: input.exchangeObservedAt || null,
    detectedAt: input.detectedAt || null,
    entryRef: posOrNull(input.entryRef),
    stopRef: posOrNull(input.stopRef), // strictly null if screener doesn't emit a stop
    dataSource: String(input.dataSource || 'unknown').slice(0, 64),
    dataFreshness: freshness,
    chartTimeframe: input.chartTimeframe || null,
    chartRef: input.chartRef || null,
    configVersion,
    mode,
    deliveryStatus,
    publicSafe: true,
  };
  return ev;
}

export function validateSignalEvent(ev) {
  const errors = [];
  if (!ev || typeof ev !== 'object') return { ok: false, errors: ['not an object'] };
  for (const k of Object.keys(ev)) {
    if (FORBIDDEN_PRIVATE_KEYS.has(k)) errors.push(`forbidden private field: ${k}`);
  }
  if (ev.schema !== SIGNAL_SCHEMA) errors.push(`invalid schema: ${ev.schema}`);
  if (!/^sig_[a-f0-9]{20}$/.test(String(ev.signalId || ''))) errors.push('invalid signalId');
  if (!SYMBOL_RE.test(String(ev.symbol || ''))) errors.push(`invalid symbol: ${ev.symbol}`);
  if (ev.isin !== null && !ISIN_RE.test(String(ev.isin))) errors.push(`invalid isin: ${ev.isin}`);
  if (!SCREENER_IDS.has(ev.screenerId)) errors.push(`unknown screenerId: ${ev.screenerId}`);
  if (!FRESHNESS.has(ev.dataFreshness)) errors.push(`invalid dataFreshness: ${ev.dataFreshness}`);
  if (!DELIVERY_STATUS.has(ev.deliveryStatus)) errors.push(`invalid deliveryStatus: ${ev.deliveryStatus}`);
  if (ev.entryRef !== null && !(typeof ev.entryRef === 'number' && Number.isFinite(ev.entryRef) && ev.entryRef > 0)) {
    errors.push('entryRef must be positive number or null');
  }
  if (ev.stopRef !== null && !(typeof ev.stopRef === 'number' && Number.isFinite(ev.stopRef) && ev.stopRef > 0)) {
    errors.push('stopRef must be positive number or null');
  }
  if (ev.mode === 'replay' && ev.deliveryStatus === 'queued') {
    errors.push('replay event must never be queued for live delivery');
  }
  if (ev.dataFreshness === 'stale' && ev.deliveryStatus === 'queued') {
    errors.push('stale event must never be queued for live delivery');
  }
  if (ev.dataFreshness === 'verified_realtime' && !ev.exchangeObservedAt) {
    errors.push('verified_realtime requires exchangeObservedAt proof');
  }
  if (ev.publicSafe !== true) errors.push('publicSafe must be true');
  return { ok: errors.length === 0, errors };
}

export function fromIntradayAlert(a, { isin = null, detectedAt, configVersion = 'intraday-v1', mode = 'live' } = {}) {
  const modeMap = { bull: 'INTRADAY_R1_BULL', bear: 'INTRADAY_S1_BEAR', wave: 'INTRADAY_R1_WAVE' };
  return createSignalEvent({
    symbol: a.symbol,
    isin,
    screenerId: modeMap[a.mode] || 'INTRADAY_R1_BULL',
    signalType: a.mode === 'bear' ? 'BREAKDOWN' : 'BREAKOUT',
    exchangeObservedAt: a.closeAt ? new Date(a.closeAt).toISOString() : null,
    detectedAt: detectedAt || new Date().toISOString(),
    entryRef: a.c,
    stopRef: null, // intraday pivot scanner does not fabricate a structural stop
    dataSource: 'intraday_feed',
    dataFreshness: 'delayed',
    chartTimeframe: a.width ? `${a.width}m` : '5m',
    chartRef: a.key ? `screen_chart:${a.key}` : null,
    configVersion,
    mode,
    deliveryStatus: mode === 'live' ? 'queued' : 'suppressed_replay',
  });
}

export function fromPaperEvent(e, { isin = null, configVersion = 'paper-v1', mode = 'live' } = {}) {
  const screenerId = e.lab === 'ALPHA' ? 'ALPHA_LAB' : 'SWING_LAB';
  return createSignalEvent({
    symbol: e.symbol,
    isin,
    screenerId,
    signalType: e.side || 'SETUP',
    exchangeObservedAt: e.day ? `${e.day}T10:00:00.000Z` : null,
    detectedAt: new Date().toISOString(),
    entryRef: e.price,
    stopRef: posOrNull(e.stop),
    dataSource: e.side === 'TRIGGER' ? 'Yahoo Spark (delayed)' : 'T1 EOD adjusted',
    dataFreshness: e.side === 'TRIGGER' ? 'delayed' : 'eod',
    chartTimeframe: e.side === 'TRIGGER' ? null : '1D',
    chartRef: e.side === 'TRIGGER' ? null : (e.chartVersion ? `eod/${e.chartVersion}/charts/${e.symbol}.json` : null),
    configVersion,
    mode,
    deliveryStatus: e.channelDelivery === 'history only' ? 'not_eligible' : (e.channelDelivery || 'queued'),
  });
}

export const SCREENER_ALERT_CAPABILITY_MATRIX = [
  { screenerId: 'INTRADAY_R1_BULL', source: 'intraday_feed.cjs -> screens.mjs', timeframe: '5m', chart: 'PNG/album (<=10)', telegram: 'LIVE', stopRef: false, dedupe: 'dest.screens.seen[SYM|bull]' },
  { screenerId: 'INTRADAY_S1_BEAR', source: 'intraday_feed.cjs -> screens.mjs', timeframe: '5m', chart: 'PNG/album (<=10)', telegram: 'LIVE', stopRef: false, dedupe: 'dest.screens.seen[SYM|bear]' },
  { screenerId: 'INTRADAY_R1_WAVE', source: 'intraday_feed.cjs -> screens.mjs', timeframe: '3m', chart: 'PNG/album (<=10)', telegram: 'LIVE', stopRef: false, dedupe: 'dest.screens.seen[SYM|wave]' },
  { screenerId: 'SWING_LAB', source: 'books.mjs + triggers.mjs -> channel.mjs', timeframe: '1D (BUY/SELL) / text (TRIGGER)', chart: '1D PNG 50-bar + SMA20', telegram: 'LIVE', stopRef: true, dedupe: 'Swing|SYM|entryDate|SIDE' },
  { screenerId: 'ALPHA_LAB', source: 'books.mjs + triggers.mjs -> channel.mjs', timeframe: '1D (BUY/SELL) / text (TRIGGER)', chart: '1D PNG 50-bar + SMA20', telegram: 'LIVE', stopRef: true, dedupe: 'ALPHA|SYM|entryDate|SIDE' },
  { screenerId: 'VCP', source: 'swing_lab_engine.js (feeds Swing Lab)', timeframe: '1D', chart: 'via Swing Lab', telegram: 'VIA_SWING_LAB', stopRef: true, dedupe: 'via Swing Lab' },
  { screenerId: '3BO', source: 'scripts/three_bo.cjs (UI/EOD only)', timeframe: '1D', chart: 'Web UI only', telegram: 'NOT_WIRED_BY_DESIGN', stopRef: false, dedupe: 'N/A' },
  { screenerId: '3BO_PRO', source: 'scripts/three_bo_view.js (UI/EOD only)', timeframe: '1D', chart: 'Web UI only', telegram: 'NOT_WIRED_BY_DESIGN', stopRef: false, dedupe: 'N/A' },
  { screenerId: 'THREE_PATTI_PRO', source: 'alpha/daily_picker.py (UI/EOD only)', timeframe: '1D', chart: 'Web UI only', telegram: 'NOT_WIRED_BY_DESIGN', stopRef: false, dedupe: 'N/A' },
];
