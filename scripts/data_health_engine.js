/* Breakout Charts T1 — Data Integrity, Provenance, IST Trading Calendar & Accounting Safety Engine
 * Single Source of Truth (BCDataHealth) used in browser & Node tests/pipelines.
 * Strictly enforces: Asia/Kolkata calendar, non-zero null discipline, safe negative-base growth checks,
 * consolidated vs standalone basis verification, stale-signal blocking, and explicit provenance metadata.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BCDataHealth = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const finite = Number.isFinite;
  const IST_OFFSET_MS = 5.5 * 3600 * 1000;
  const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

  function isValidIso(d) {
    if (typeof d !== 'string' || !ISO_RE.test(d)) return false;
    const ms = Date.parse(d + 'T00:00:00Z');
    return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === d;
  }

  function toIstDate(now = new Date()) {
    const ms = now instanceof Date ? now.getTime() : Number(now);
    const d = new Date((Number.isFinite(ms) ? ms : Date.now()) + IST_OFFSET_MS);
    return {
      iso: d.toISOString().slice(0, 10),
      time: d.toISOString().slice(11, 19),
      hhmm: d.getUTCHours() * 100 + d.getUTCMinutes(),
      dow: d.getUTCDay(), // 0 Sun .. 6 Sat
    };
  }

  function previousWeekdayIso(iso) {
    if (!isValidIso(iso)) return null;
    let ms = Date.parse(iso + 'T00:00:00Z') - 86400000;
    for (let i = 0; i < 10; i++) {
      const d = new Date(ms);
      const dow = d.getUTCDay();
      if (dow !== 0 && dow !== 6) return d.toISOString().slice(0, 10);
      ms -= 86400000;
    }
    return null;
  }

  function sessionCalendar(holidays) {
    const hol = new Set(Array.isArray(holidays) ? holidays : []);
    return iso => {
      if (!isValidIso(iso)) return false;
      const dow = new Date(iso + 'T00:00:00Z').getUTCDay();
      return dow !== 0 && dow !== 6 && !hol.has(iso);
    };
  }

  function expectedEodSession(now = new Date(), calendar = null) {
    const cal = calendar || (typeof globalThis !== 'undefined' ? globalThis.Swing : null);
    if (typeof cal?.expected === 'function') return cal.expected(now);
    const ist = toIstDate(now);
    const isTradingDay = sessionCalendar(null);
    // Regular NSE close settles after ~16:00 IST; before that expect prior trading session.
    let cursor = (ist.hhmm >= 1600 && isTradingDay(ist.iso)) ? ist.iso : previousWeekdayIso(ist.iso);
    for (let i = 0; i < 14 && cursor; i++) {
      if (isTradingDay(cursor)) return cursor;
      cursor = previousWeekdayIso(cursor);
    }
    return ist.iso;
  }

  function calendarDaysBetween(fromIso, toIso) {
    if (!isValidIso(fromIso) || !isValidIso(toIso)) return null;
    return Math.round((Date.parse(toIso + 'T00:00:00Z') - Date.parse(fromIso + 'T00:00:00Z')) / 86400000);
  }

  function classifyFreshness(latestSessionIso, now = new Date(), calendar = null) {
    if (!isValidIso(latestSessionIso)) {
      return { status: 'UNAVAILABLE', fresh: false, allowSignals: false, ageDays: null, expectedSession: expectedEodSession(now, calendar), reason: 'No verified NSE session date' };
    }
    const expected = expectedEodSession(now, calendar);
    const ageDays = calendarDaysBetween(latestSessionIso, expected);
    if (ageDays === null) {
      return { status: 'UNAVAILABLE', fresh: false, allowSignals: false, ageDays: null, expectedSession: expected, reason: 'Invalid session date' };
    }
    if (ageDays < 0) {
      return { status: 'FUTURE_ANOMALY', fresh: false, allowSignals: false, ageDays, expectedSession: expected, reason: `Session ${latestSessionIso} is ahead of expected IST session ${expected}` };
    }
    if (ageDays === 0) {
      return { status: 'FRESH', fresh: true, allowSignals: true, ageDays: 0, expectedSession: expected, reason: `Aligned with expected NSE session ${expected}` };
    }
    if (ageDays <= 3) {
      return { status: 'DELAYED', fresh: false, allowSignals: false, ageDays, expectedSession: expected, reason: `Latest EOD ${latestSessionIso} lags expected ${expected} by ${ageDays}d (holiday/pending update check)` };
    }
    return { status: 'STALE', fresh: false, allowSignals: false, ageDays, expectedSession: expected, reason: `Stale EOD (${latestSessionIso} vs expected ${expected}, ${ageDays}d behind) — active setups suppressed` };
  }

  /**
   * Safe YoY / QoQ / Multi-period percentage growth.
   * Never computes misleading percentage from negative or zero denominators.
   */
  function safePctGrowth(curr, prev) {
    const c = curr === null || curr === undefined || curr === '' ? NaN : Number(curr);
    const p = prev === null || prev === undefined || prev === '' ? NaN : Number(prev);
    if (!finite(c) || !finite(p)) {
      return { pct: null, comparable: false, status: 'unavailable', label: 'Unavailable', note: 'Missing observation' };
    }
    if (p <= 0 && c > 0) {
      return { pct: null, comparable: false, status: 'turnaround', label: 'Turnaround (+)', note: `Swung from ${p.toFixed(2)} to +${c.toFixed(2)}` };
    }
    if (p > 0 && c <= 0) {
      return { pct: null, comparable: false, status: 'deteriorated_to_loss', label: 'Swung to loss', note: `Swung from +${p.toFixed(2)} to ${c.toFixed(2)}` };
    }
    if (p <= 0 && c <= 0) {
      const improved = c > p;
      return {
        pct: null,
        comparable: false,
        status: improved ? 'loss_narrowed' : c < p ? 'loss_widened' : 'flat_loss',
        label: improved ? 'Loss narrowed' : c < p ? 'Loss widened' : 'Flat loss',
        note: `${p.toFixed(2)} → ${c.toFixed(2)} (both non-positive; % undefined)`,
      };
    }
    // Positive prior base: compute genuine % change
    const rawPct = ((c / p) - 1) * 100;
    const rounded = Math.round(rawPct * 10) / 10;
    const lowBase = p > 0 && Math.abs(rawPct) >= 300;
    return {
      pct: rounded,
      comparable: true,
      status: lowBase ? 'low_base_surge' : 'ok',
      label: (rounded > 0 ? '+' : '') + rounded.toFixed(1) + '%',
      lowBase,
      note: lowBase ? 'Very high growth vs small positive base — inspect rupees magnitude' : '',
    };
  }

  /**
   * Detect mixed Standalone vs Consolidated reporting basis across quarterly or annual sets.
   */
  function checkBasisConsistency(periods = []) {
    const valid = periods
      .filter(p => p && typeof p === 'object' && p.basis)
      .map(p => ({ period: p.period || p.end || '', basis: String(p.basis).trim() }))
      .filter(x => x.basis && x.basis.toLowerCase() !== 'unknown');
    const unique = [...new Set(valid.map(x => x.basis))];
    if (!unique.length) {
      return { status: 'unknown', consistent: null, primaryBasis: 'Unknown', bases: [], warning: 'Reporting basis metadata absent' };
    }
    if (unique.length === 1) {
      return { status: 'consistent', consistent: true, primaryBasis: unique[0], bases: unique, warning: '' };
    }
    return {
      status: 'mixed_basis',
      consistent: false,
      primaryBasis: valid[0].basis,
      bases: unique,
      warning: `Mixed reporting basis (${unique.join(' vs ')}) — YoY comparisons must use matching basis quarters`,
    };
  }

  /**
   * Standard provenance wrapper for any displayed figure or score.
   */
  function makeProvenance({
    source = 'Unavailable',
    period = 'Unavailable',
    availableDate = 'Unavailable',
    updatedAt = 'Unavailable',
    methodology = 'Deterministic formula',
    status = 'available',
    missingInputs = [],
  } = {}) {
    return {
      source: source || 'Unavailable',
      period: period || 'Unavailable',
      availableDate: availableDate || 'Unavailable',
      updatedAt: updatedAt || 'Unavailable',
      methodology: methodology || 'Deterministic formula',
      status: missingInputs.length && status === 'available' ? 'partial' : status,
      missingInputs: [...missingInputs],
    };
  }

  /**
   * Reconcile accounting identity consistency for one P&L statement row:
   * Rev - Exp ~= OP (±2% or ₹2 Cr rounding tolerance) & PBT - Tax ~= PAT
   */
  function checkStatementConsistency(row) {
    if (!row || typeof row !== 'object') return { ok: null, issues: ['Statement row unavailable'] };
    const issues = [];
    const rev = Number(row.rev);
    const exp = Number(row.exp);
    const op = Number(row.op);
    if (finite(rev) && finite(exp) && finite(op)) {
      const calcOp = rev - exp;
      const tol = Math.max(2.5, Math.abs(rev) * 0.02);
      if (Math.abs(calcOp - op) > tol) {
        issues.push(`Rev (${rev.toFixed(1)}) - Exp (${exp.toFixed(1)}) = ${calcOp.toFixed(1)} diverges from OP (${op.toFixed(1)})`);
      }
    }
    const pbt = Number(row.pbt);
    const tax = Number(row.tax);
    const pat = Number(row.pat);
    if (finite(pbt) && finite(tax) && finite(pat)) {
      const calcPat = pbt - tax;
      const tol = Math.max(2.5, Math.abs(pbt) * 0.03);
      if (Math.abs(calcPat - pat) > tol) {
        issues.push(`PBT (${pbt.toFixed(1)}) - Tax (${tax.toFixed(1)}) = ${calcPat.toFixed(1)} diverges from PAT (${pat.toFixed(1)})`);
      }
    }
    return { ok: issues.length === 0, issues };
  }

  /**
   * Comprehensive integrity audit across snapshot, fundamentals, ownership & catalyst feeds.
   */
  function auditIntegrity({ snap, mc, liveFundamentals, liveEvents, liveDeals, secMaster, listingDates, now = new Date() } = {}) {
    const active = Array.isArray(snap?.active) ? snap.active : [];
    const allMetrics = Array.isArray(snap?.metrics) ? snap.metrics : [];
    const latest = snap?.latest || '';
    const freshness = classifyFreshness(latest, now);

    const seenSym = new Set();
    const duplicateSymbols = [];
    const staleSymbols = [];
    const unresolvedCorpActions = [];
    const unverifiedBridge = [];
    const badBars = [];
    const extremeGaps = [];

    for (const m of allMetrics) {
      if (!m?.symbol) continue;
      if (seenSym.has(m.symbol)) duplicateSymbols.push(m.symbol);
      seenSym.add(m.symbol);
      if (m.stale || (latest && m.date && m.date < latest)) staleSymbols.push(m.symbol);
      if (m.adjustmentStatus === 'unresolved' || (m.excluded && /corporate/i.test(String(m.exclusionReason || '')))) {
        unresolvedCorpActions.push(m.symbol);
      }
      if (m.unverifiedBridge) unverifiedBridge.push(m.symbol);
      if (!finite(m.close) || m.close <= 0) badBars.push(m.symbol);
      if (finite(m.change) && Math.abs(m.change) > 25) extremeGaps.push({ symbol: m.symbol, change: m.change });
    }

    // Check fundamentals consistency & missing quarters across active symbols
    const stmts = liveFundamentals?.statements || {};
    const qMap = liveFundamentals?.q || mc?.q || {};
    const hMap = liveFundamentals?.h || mc?.h || {};
    let fundCovered = 0;
    let ttmReadyCount = 0;
    let mixedBasisCount = 0;
    let inconsistentStatements = 0;
    const sampleMixed = [];
    const sampleInconsistent = [];
    let missingQuartersCount = 0;
    let ownCovered = 0;

    for (const m of active) {
      const sym = m.symbol;
      const st = stmts[sym];
      const q = qMap[sym];
      if (st || (Array.isArray(q) && q.length)) fundCovered++;
      else missingQuartersCount++;
      const qHist = Array.isArray(st?.quarterly_history) ? st.quarterly_history : [];
      const baseQ = mc?.s?.[sym]?.['Quarterly results']?.Sales ? Object.keys(mc.s[sym]['Quarterly results'].Sales).length : 0;
      if ((Array.isArray(q) && q.length >= 8) || (qHist.length + baseQ >= 8)) ttmReadyCount++;
      const bCheck = checkBasisConsistency(qHist.map(r => ({ period: r.e || r.end, basis: st?.reporting_basis || r.basis })));
      if (bCheck.status === 'mixed_basis') {
        mixedBasisCount++;
        if (sampleMixed.length < 10) sampleMixed.push(sym);
      }
      if (st?.quarter) {
        const sc = checkStatementConsistency(st.quarter);
        if (sc.ok === false) {
          inconsistentStatements++;
          if (sampleInconsistent.length < 10) sampleInconsistent.push({ symbol: sym, issues: sc.issues });
        }
      }
      if (Array.isArray(hMap[sym]) && hMap[sym].length) ownCovered++;
    }

    const totalActive = active.length;
    const covPct = n => (totalActive ? Math.round((n / totalActive) * 1000) / 10 : null);

    // Track symbol transitions from listingDates / security master when present
    const isinSet = new Set();
    let isinMapped = 0;
    let renameCount = 0;
    const smMap = secMaster?.bySymbol || secMaster || {};
    const ldRec = listingDates?.records || {};
    for (const m of active) {
      const isin = ldRec[m.symbol]?.isin || smMap[m.symbol]?.isin || '';
      if (/^[A-Z0-9]{12}$/.test(isin)) {
        isinMapped++;
        isinSet.add(isin);
      }
      if (Array.isArray(smMap[m.symbol]?.previousSymbols) && smMap[m.symbol].previousSymbols.length) renameCount++;
    }

    const criticalIssues = [];
    if (duplicateSymbols.length) criticalIssues.push(`${duplicateSymbols.length} duplicate ticker record(s)`);
    if (badBars.length) criticalIssues.push(`${badBars.length} invalid/non-positive price record(s)`);
    if (freshness.status === 'STALE') criticalIssues.push(freshness.reason);

    return {
      schema: 't1-data-integrity-audit-v1',
      auditedAtIst: toIstDate(now).iso + ' ' + toIstDate(now).time + ' IST',
      freshness,
      counts: {
        totalMetrics: allMetrics.length,
        activeSymbols: totalActive,
        duplicateSymbols: duplicateSymbols.length,
        staleSymbols: staleSymbols.length,
        unresolvedCorpActions: unresolvedCorpActions.length,
        unverifiedBridge: unverifiedBridge.length,
        badBars: badBars.length,
        extremeGaps: extremeGaps.length,
        fundCovered,
        missingQuartersCount,
        ttmReadyCount,
        mixedBasisCount,
        inconsistentStatements,
        ownCovered,
        isinMapped,
        uniqueIsins: isinSet.size,
        renameCount,
        eventsCount: Array.isArray(liveEvents?.events) ? liveEvents.events.length : 0,
        dealsCount: Array.isArray(liveDeals?.rows) ? liveDeals.rows.length : 0,
      },
      coveragePct: {
        fundamentals: covPct(fundCovered),
        ttmReady: covPct(ttmReadyCount),
        ownership: covPct(ownCovered),
        isin: covPct(isinMapped),
      },
      samples: {
        duplicateSymbols: duplicateSymbols.slice(0, 10),
        staleSymbols: staleSymbols.slice(0, 15),
        unresolvedCorpActions: unresolvedCorpActions.slice(0, 15),
        extremeGaps: extremeGaps.slice(0, 15),
        sampleMixed,
        sampleInconsistent,
      },
      criticalIssues,
      healthy: criticalIssues.length === 0 && freshness.status !== 'UNAVAILABLE' && unresolvedCorpActions.length === 0,
    };
  }

  /**
   * Distinguish expected holiday, delayed feed, missing history, failed refresh,
   * valid zero-candidate day, and ready state for cross-screen sync UI & automation guards.
   */
  function classifyFeedState({
    latestSession = '',
    expectedSession = '',
    holidaySet = null,
    now = new Date(),
    isMissingHistory = false,
    refreshError = '',
    candidateCount = null,
    sessionMismatch = false,
  } = {}) {
    if (refreshError) {
      return { state: 'REFRESH_FAILED', label: 'Refresh failed', allowAutoActions: false, retryable: true, reason: String(refreshError) };
    }
    if (sessionMismatch) {
      return { state: 'SESSION_MISMATCH', label: 'Session mismatch', allowAutoActions: false, retryable: true, reason: 'Sources are on different market sessions — combined entries suspended' };
    }
    if (isMissingHistory || !isValidIso(latestSession)) {
      return { state: 'MISSING_HISTORY', label: 'History missing', allowAutoActions: false, retryable: true, reason: 'Required market history or session date is unavailable' };
    }
    const ist = toIstDate(now);
    const hol = holidaySet instanceof Set ? holidaySet : new Set(Array.isArray(holidaySet) ? holidaySet : []);
    const exp = isValidIso(expectedSession) ? expectedSession : expectedEodSession(now);
    const isTodayHolidayOrWeekend = ist.dow === 0 || ist.dow === 6 || hol.has(ist.iso);
    if (latestSession < exp) {
      // Preceding session while calendar day is an expected NSE holiday/weekend
      let cursor = previousWeekdayIso(exp);
      while (cursor && hol.has(cursor)) cursor = previousWeekdayIso(cursor);
      if (isTodayHolidayOrWeekend && (latestSession === cursor || latestSession === exp)) {
        return { state: 'HOLIDAY_EXPECTED', label: 'Holiday (expected)', allowAutoActions: true, retryable: false, reason: `Market closed on ${ist.iso}; showing latest session ${latestSession}` };
      }
      if (hol.has(exp) && latestSession === cursor) {
        return { state: 'HOLIDAY_EXPECTED', label: 'Holiday (expected)', allowAutoActions: true, retryable: false, reason: `${exp} is an NSE holiday; showing ${latestSession}` };
      }
      return { state: 'FEED_DELAYED', label: 'Feed delayed', allowAutoActions: false, retryable: true, reason: `Latest session ${latestSession} lags expected ${exp}` };
    }
    if (candidateCount === 0) {
      return { state: 'VALID_ZERO_CANDIDATES', label: '0 setups (valid)', allowAutoActions: true, retryable: false, reason: `Verified ${latestSession} close — zero qualifying candidates today` };
    }
    return { state: 'READY', label: 'Up to date', allowAutoActions: true, retryable: false, reason: `Aligned on session ${latestSession}` };
  }

  function buildSuiteManifest({
    sessionDate = '',
    revision = '',
    schemaVersion = 1,
    modelVersion = 't1-lab-v1',
    policyId = 'EXEC_3PCT_V1',
    generatedAt = new Date().toISOString(),
    dependencies = {},
    preCapCounts = {},
    postCapCounts = {},
    files = {},
  } = {}) {
    return {
      schema: 't1-suite-manifest-v1',
      sessionDate: String(sessionDate || ''),
      revision: String(revision || ''),
      schemaVersion,
      modelVersion: String(modelVersion || ''),
      policyId: String(policyId || ''),
      generatedAt: String(generatedAt || ''),
      dependencies: { ...dependencies },
      exportCounts: {
        preCap: { ...preCapCounts },
        postCap: { ...postCapCounts },
      },
      files: { ...files },
    };
  }

  function buildDatasetReconciliation({ picks = null, radar = null, breadth = null, groups = null, scan = null, swinglab = null } = {}) {
    return [
      { id: 'picker_eq', label: 'Daily Picker (EQ Bhavcopy)', count: picks?.eq_symbols_latest ?? null, session: picks?.session_date || picks?.data_health?.latest_session || '', rule: 'All active NSE EQ rows in bhavcopy' },
      { id: 'browser_radar', label: 'Browser Radar Tape', count: radar?.count ?? (Array.isArray(radar?.metrics) ? radar.metrics.length : null), session: radar?.latest || '', rule: 'Bridge-verified EOD histories (unresolved actions excluded)' },
      { id: 'breadth', label: 'Breadth Universe', count: breadth?.coverage?.universeCount ?? null, session: breadth?.latest || '', rule: 'Common equities passing raw price & liquidity filters' },
      { id: 'groups_matrix', label: 'Groups / RRG Matrix', count: groups?.matrix?.stockCount ?? null, session: groups?.latest || '', rule: 'Mapped equities with RS history' },
      { id: 'scanner', label: 'Scanner (scan.json)', count: scan?.coverage?.symbolsEvaluated ?? null, session: scan?.latest || '', rule: 'Date-aligned adjusted + raw OHLCV (≥50 sessions)' },
      { id: 'liquid_research', label: 'Swing Lab Liquid Universe', count: swinglab?.symbolsScanned ?? null, session: swinglab?.lastDate || '', rule: 'Top liquid equities by 20D turnover (≥220 sessions)' },
    ];
  }

  return {
    REVISION: 't1-data-health-r3',
    isValidIso,
    toIstDate,
    previousWeekdayIso,
    sessionCalendar,
    expectedEodSession,
    calendarDaysBetween,
    classifyFreshness,
    classifyFeedState,
    buildSuiteManifest,
    buildDatasetReconciliation,
    safePctGrowth,
    checkBasisConsistency,
    checkStatementConsistency,
    makeProvenance,
    auditIntegrity,
  };
});
