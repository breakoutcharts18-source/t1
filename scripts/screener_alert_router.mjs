/**
 * T1 V6.2 — Unified Screener-to-Telegram Alert Router (Flag-Gated, Mock-Ready)
 *
 * Extends `t1-signal-event-v1` to 3BO, 3BO Pro, Three Patti Pro, VCP, and all
 * existing supported T1 screeners while keeping existing Intraday, Swing Lab,
 * and Alpha Lab live channels untouched.
 *
 * Safety:
 *   - Disabled for public Telegram by default (`enabled: false`) so zero
 *     historical, replay, or unapproved experimental alerts flood the channel.
 *   - NEVER fabricates stop-loss or target prices (`stopRef: null` if absent).
 *   - NEVER leaks quantities, capital, balance, or private P&L.
 *   - Durable deduplication, receipt tracking, 429 retry backoff, and stale/closed suppression.
 */
import E from './intraday_engine.js';
import { createRequire } from 'node:module';
import { createSignalEvent, validateSignalEvent } from './signal_event_contract.mjs';

const rules = createRequire(import.meta.url)('../data/sebi-rules.json');

function posOrNull(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function normalizeThreeBoSignals(rows = [], { sessionDate, isPro = false, mode = 'replay', isinMap = {} } = {}) {
  const out = [];
  for (const r of rows) {
    const sym = String(r?.sym || r?.symbol || '').trim().toUpperCase();
    if (!E.validSymbol(sym)) continue;
    const rowPro = Boolean(isPro || r?.pro === true);
    const screenerId = rowPro ? '3BO_PRO' : '3BO';
    // Strict: never invent a stop if the 3BO row does not supply a verified positive stop < entry!
    const entry = posOrNull(r?.entry ?? r?.close ?? r?.pivot);
    const rawStop = posOrNull(r?.stop ?? r?.stopRef);
    const stopRef = entry && rawStop && rawStop < entry ? rawStop : null;
    const ev = createSignalEvent({
      symbol: sym,
      isin: isinMap[sym] || null,
      screenerId,
      signalType: String(r?.stage || 'BREAKOUT').toUpperCase(),
      exchangeObservedAt: sessionDate ? `${sessionDate}T10:00:00.000Z` : null,
      detectedAt: new Date().toISOString(),
      entryRef: entry,
      stopRef,
      dataSource: 'T1 EOD 3BO',
      dataFreshness: 'eod',
      chartTimeframe: '1D',
      chartRef: sessionDate ? `eod/charts/${sym}.json#${sessionDate}` : null,
      configVersion: rowPro ? '3bo-pro-v1' : '3bo-v1',
      mode,
      deliveryStatus: mode === 'live' ? 'queued' : 'suppressed_replay',
    });
    out.push(ev);
  }
  return out;
}

export function normalizeThreePattiSignals(rows = [], { sessionDate, mode = 'replay', isinMap = {} } = {}) {
  const out = [];
  for (const r of rows) {
    const sym = String(r?.symbol || r?.sym || '').trim().toUpperCase();
    if (!E.validSymbol(sym)) continue;
    const entry = posOrNull(r?.pivot ?? r?.entry ?? r?.close);
    const rawStop = posOrNull(r?.stop_ref ?? r?.stop);
    const stopRef = entry && rawStop && rawStop < entry ? rawStop : null;
    out.push(createSignalEvent({
      symbol: sym,
      isin: isinMap[sym] || null,
      screenerId: 'THREE_PATTI_PRO',
      signalType: String(r?.signal_type || 'SETUP').toUpperCase(),
      exchangeObservedAt: sessionDate ? `${sessionDate}T10:00:00.000Z` : null,
      detectedAt: new Date().toISOString(),
      entryRef: entry,
      stopRef,
      dataSource: 'T1 EOD Three Patti Pro',
      dataFreshness: 'eod',
      chartTimeframe: '1D',
      chartRef: sessionDate ? `eod/charts/${sym}.json#${sessionDate}` : null,
      configVersion: 'three-patti-pro-v1',
      mode,
      deliveryStatus: mode === 'live' ? 'queued' : 'suppressed_replay',
    }));
  }
  return out;
}

export function formatPublicAlertText(ev) {
  const lines = [
    `T1 · ${ev.screenerId.replaceAll('_', ' ')} · ${ev.symbol}`,
    `${ev.signalType} · ${ev.chartTimeframe || 'EOD'} · ${ev.dataFreshness.toUpperCase()}`,
  ];
  if (ev.entryRef !== null) lines.push(`Trigger/Ref: ₹${ev.entryRef.toFixed(2)}`);
  if (ev.stopRef !== null) lines.push(`Stop Ref: ₹${ev.stopRef.toFixed(2)}`);
  if (ev.exchangeObservedAt) lines.push(`Observed: ${ev.exchangeObservedAt}`);
  lines.push('Signal only · No broker orders');
  return lines.join('\n').slice(0, 1024);
}

export async function routeScreenerAlerts(events, {
  enabled = false, // OFF by default until owner explicitly approves public channel rollout!
  nowMs = Date.now(),
  chatId,
  bot,
  receiptStore = {},
  saveReceipts = async () => {},
  renderChart = null,
} = {}) {
  const today = E.session(nowMs);
  const marketDay = E.tradingDay(today, rules);
  const results = { emitted: 0, deduped: 0, suppressed: 0, rejected: 0, unknown: 0, retryAfterMs: 0, receipts: receiptStore };

  for (const ev of events) {
    const check = validateSignalEvent(ev);
    if (!check.ok) {
      results.rejected++;
      receiptStore[ev?.signalId || 'invalid'] = { status: 'rejected', errors: check.errors, at: new Date(nowMs).toISOString() };
      continue;
    }
    if (receiptStore[ev.signalId] && ['sent', 'unknown'].includes(receiptStore[ev.signalId].status)) {
      results.deduped++;
      continue;
    }
    if (ev.mode !== 'live' || ev.dataFreshness === 'stale' || ev.dataFreshness === 'unavailable') {
      results.suppressed++;
      receiptStore[ev.signalId] = { status: ev.mode !== 'live' ? 'suppressed_replay' : 'suppressed_stale', at: new Date(nowMs).toISOString() };
      continue;
    }
    if (!marketDay && ev.dataFreshness !== 'eod') {
      results.suppressed++;
      receiptStore[ev.signalId] = { status: 'suppressed_closed', at: new Date(nowMs).toISOString() };
      continue;
    }
    if (!enabled) {
      results.suppressed++;
      receiptStore[ev.signalId] = { status: 'suppressed_disabled', at: new Date(nowMs).toISOString() };
      continue;
    }
    if (!bot || !chatId) {
      results.rejected++;
      continue;
    }

    // Persist ambiguous 'unknown' BEFORE network call so crashes never double-post!
    receiptStore[ev.signalId] = { status: 'unknown', screenerId: ev.screenerId, symbol: ev.symbol, at: new Date(nowMs).toISOString() };
    await saveReceipts(receiptStore);

    let photo = null;
    if (typeof renderChart === 'function' && ev.chartRef) {
      try { photo = await renderChart(ev); } catch { photo = null; }
    }
    const text = formatPublicAlertText(ev);
    const target = { chat_id: chatId, protect_content: true };
    let res = photo
      ? await bot.post('sendPhoto', { ...target, caption: text }, [photo])
      : await bot.post('sendMessage', { ...target, text, link_preview_options: { is_disabled: true } });

    if (photo && [400, 403].includes(res?.code)) {
      photo = null;
      res = await bot.post('sendMessage', { ...target, text, link_preview_options: { is_disabled: true } });
    }
    const msgId = res?.result?.message_id ?? res?.message_id;
    if (!res?.code && Number.isSafeInteger(msgId) && msgId > 0) {
      results.emitted++;
      receiptStore[ev.signalId] = { status: 'sent', messageId: msgId, format: photo ? 'chart' : 'text', screenerId: ev.screenerId, symbol: ev.symbol, at: new Date(nowMs).toISOString() };
    } else if (res?.code === 429 && res?.retry) {
      results.retryAfterMs = Math.max(results.retryAfterMs, res.retry * 1000);
      receiptStore[ev.signalId] = { status: 'queued', retryAt: nowMs + res.retry * 1000, at: new Date(nowMs).toISOString() };
    } else if (res?.code === 400) {
      results.rejected++;
      receiptStore[ev.signalId] = { status: 'rejected', code: 400, at: new Date(nowMs).toISOString() };
    } else {
      results.unknown++;
    }
    await saveReceipts(receiptStore);
  }
  return results;
}
