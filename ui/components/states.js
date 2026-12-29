/* Breakout Charts T1 v2 — Reusable UI States & Market Badges
 * Enforces T3 (market colors always paired with icon + text) and T9 (loading/empty/error states).
 */
(() => {
  'use strict';

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

  const parseFinite = v => {
    if (v === null || v === undefined || typeof v === 'boolean') return NaN;
    if (typeof v === 'string' && !v.trim()) return NaN;
    const n = Number(v);
    return Number.isFinite(n) ? n : NaN;
  };

  function fmtNum(v, decimals = 2) {
    const n = parseFinite(v);
    if (!Number.isFinite(n)) return 'Not available';
    return new Intl.NumberFormat('en-IN', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(n);
  }

  function fmtInt(v) {
    const n = parseFinite(v);
    if (!Number.isFinite(n)) return 'Not available';
    return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(n);
  }

  function fmtINR(v, decimals = 0) {
    const n = parseFinite(v);
    if (!Number.isFinite(n)) return 'Not available';
    return '₹' + new Intl.NumberFormat('en-IN', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(n);
  }

  function statusBadge(tone, label, iconChar = '') {
    const map = {
      up: { cls: 'badge-up', icon: iconChar || '▲' },
      down: { cls: 'badge-down', icon: iconChar || '▼' },
      caution: { cls: 'badge-caution', icon: iconChar || '!' },
      accent: { cls: 'badge-accent', icon: iconChar || '●' },
      neutral: { cls: 'badge-neutral', icon: iconChar || '•' },
    };
    const m = map[tone] || map.neutral;
    return `<span class="badge ${m.cls}"><span aria-hidden="true">${esc(m.icon)}</span><span>${esc(label)}</span></span>`;
  }

  function sourceStrip(items) {
    const parts = (items || []).filter(Boolean).map(it => {
      const val = it.value !== null && it.value !== undefined && it.value !== '' ? it.value : 'Not available';
      return `<span>${esc(it.label)}: <strong>${esc(val)}</strong></span>`;
    });
    return `<div class="source-strip">${parts.join('<span aria-hidden="true">·</span>')}</div>`;
  }

  function renderLoading(title = 'Loading data', detail = 'Fetching the latest available feed.') {
    return `
      <div class="state-box" role="status" aria-live="polite">
        <div class="state-title"><span class="spinner" aria-hidden="true"></span><span>${esc(title)}</span></div>
        <p class="state-text">${esc(detail)}</p>
        <div class="skeleton-line mid"></div>
        <div class="skeleton-line short"></div>
      </div>`;
  }

  function renderEmpty(title, detail, actionHtml = '') {
    return `
      <div class="state-box">
        <div class="state-title">${esc(title)}</div>
        <p class="state-text">${esc(detail)}</p>
        ${actionHtml ? `<div class="row" style="margin-top:8px">${actionHtml}</div>` : ''}
      </div>`;
  }

  function renderError(title, detail, retryId = '') {
    return `
      <div class="state-box" role="alert">
        <div class="state-title">${statusBadge('down', 'Error', '✕')}<span>${esc(title)}</span></div>
        <p class="state-text">${esc(detail)}</p>
        ${retryId ? `<div class="row" style="margin-top:8px"><button type="button" class="btn btn-sm" id="${esc(retryId)}">Retry</button></div>` : ''}
      </div>`;
  }

  window.T1UI = {
    esc, fmtNum, fmtInt, fmtINR, statusBadge, sourceStrip,
    renderLoading, renderEmpty, renderError,
  };
})();
