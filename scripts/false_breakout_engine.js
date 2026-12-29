/* Breakout Charts T1 — False Breakout Detection & Out-of-Sample Calibration Engine (BCFalseBreakout)
 * Investigates 14 structural, volume, market, and fundamental failure factors,
 * compares an interpretable logistic model strictly against a simple rule-based baseline
 * out-of-sample (chronological train/test split with embargo), reports 5-bin calibration
 * & market-regime breakdown, and EXCLUDES ML probabilities from ranking if it fails to beat baseline.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BCFalseBreakout = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const finite = Number.isFinite;
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
  const sigmoid = z => 1 / (1 + Math.exp(-clamp(z, -25, 25)));
  const round = (v, d = 2) => (finite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
  const dayNum = d => Date.parse(d + 'T00:00:00Z') / 86400000;

  const FACTORS = [
    { key: 'weakClose', label: 'Weak closing range (CLV < 0.45)', weightHint: 1 },
    { key: 'lowVol', label: 'Insufficient breakout volume (RVOL < 1.5x)', weightHint: 1 },
    { key: 'largeGap', label: 'Excessive opening gap (> 3.5%)', weightHint: 1 },
    { key: 'extendedMa', label: 'Excessive extension above 50 DMA (> 15%)', weightHint: 1 },
    { key: 'looseBase', label: 'Loose / volatile 10D structure (> 14% range)', weightHint: 1 },
    { key: 'repeatFail', label: 'Repeated failed pivot attempts (>= 2 in 60D)', weightHint: 1 },
    { key: 'rsDeteriorating', label: 'Deteriorating relative performance (21D <= 0%)', weightHint: 1 },
    { key: 'weakSector', label: 'Weak industry participation (< 40% >50D)', weightHint: 1 },
    { key: 'negEarnings', label: 'Negative latest earnings trend', weightHint: 1 },
    { key: 'highPledge', label: 'High promoter pledging (>= 15%)', weightHint: 1 },
    { key: 'overheadRes', label: 'Nearby 252D overhead supply (1–6% above pivot)', weightHint: 1 },
    { key: 'distDays', label: 'Distribution days in base (>= 4 in 20D)', weightHint: 1 },
    { key: 'weakBreadth', label: 'Weak market breadth (< 40% >20 DMA)', weightHint: 1 },
    { key: 'exhaustion', label: 'Vertical exhaustion (> 45% run over 63D)', weightHint: 1 },
  ];

  function extractEvents(universe, { breadthByDate, sectorParticipation, fundRiskBySym } = {}) {
    const out = [];
    for (const u of Array.isArray(universe) ? universe : []) {
      const a = u?.bars || u?.a;
      const sym = u?.symbol || u?.s;
      if (!sym || !Array.isArray(a) || a.length < 75) continue;
      const n = a.length;

      // Prefix SMA50 & SMA200
      const sma50 = new Float64Array(n).fill(NaN);
      let s50 = 0;
      for (let i = 0; i < n; i++) {
        s50 += a[i][4];
        if (i >= 50) s50 -= a[i - 50][4];
        if (i >= 49) sma50[i] = s50 / 50;
      }

      const fund = fundRiskBySym?.get?.(sym) || u?.fundRisk || {};
      for (let i = 64; i < n; i++) {
        const b = a[i], p = a[i - 1];
        if (!b || !p || b[4] <= 0 || p[4] <= 0 || b[5] <= 0) continue;
        let pivot = -Infinity, priorPivot = -Infinity, sumV = 0, vn = 0;
        let hi10 = -Infinity, lo10 = Infinity, dist20 = 0;
        for (let k = i - 20; k < i; k++) {
          if (a[k][2] > pivot) pivot = a[k][2];
          if (a[k][5] > 0) { sumV += a[k][5]; vn++; }
          if (k > i - 20 && a[k][4] < a[k - 1][4] * 0.998 && a[k][5] > a[k - 1][5]) dist20++;
        }
        for (let k = i - 21; k < i - 1; k++) if (a[k][2] > priorPivot) priorPivot = a[k][2];
        for (let k = i - 10; k < i; k++) {
          if (a[k][2] > hi10) hi10 = a[k][2];
          if (a[k][3] < lo10) lo10 = a[k][3];
        }
        const close = b[4];
        if (!(close >= pivot && close <= pivot * 1.05 && p[4] < priorPivot)) continue;
        const va20 = vn >= 10 ? sumV / vn : NaN;
        if (!finite(va20) || va20 <= 0) continue;

        // Prior failed attempt count in [i-60..i-2]
        let failAttempts = 0;
        for (let k = Math.max(20, i - 60); k < i - 2; k++) {
          let ph = -Infinity;
          for (let q = k - 20; q < k; q++) if (a[q][2] > ph) ph = a[q][2];
          if (a[k][2] >= ph * 0.995 && a[k][4] < ph && a[k + 1][4] < ph) failAttempts++;
        }
        // Overhead 252D resistance
        let hi252 = -Infinity;
        for (let k = Math.max(0, i - 252); k < i; k++) if (a[k][2] > hi252) hi252 = a[k][2];

        const range = b[2] - b[3];
        const clv = range > 0 ? (close - b[3]) / range : 0.5;
        const rvol = b[5] / va20;
        const gapPct = ((b[1] / p[4]) - 1) * 100;
        const ext50 = finite(sma50[i]) && sma50[i] > 0 ? ((close / sma50[i]) - 1) * 100 : 0;
        const baseWidth10 = lo10 > 0 ? ((hi10 / lo10) - 1) * 100 : 0;
        const ret21 = i >= 21 && a[i - 21][4] > 0 ? ((close / a[i - 21][4]) - 1) * 100 : 5;
        const ret63 = i >= 63 && a[i - 63][4] > 0 ? ((close / a[i - 63][4]) - 1) * 100 : 10;
        const overheadDistPct = hi252 > close ? ((hi252 / close) - 1) * 100 : 99;
        const secAbv50 = sectorParticipation?.get?.(u.sector || u.g);
        const mktBreadth = breadthByDate?.get?.(b[0]);

        const flags = {
          weakClose: clv < 0.45 ? 1 : 0,
          lowVol: rvol < 1.5 ? 1 : 0,
          largeGap: gapPct > 3.5 ? 1 : 0,
          extendedMa: ext50 > 15 ? 1 : 0,
          looseBase: baseWidth10 > 14 ? 1 : 0,
          repeatFail: failAttempts >= 2 ? 1 : 0,
          rsDeteriorating: ret21 <= 0 ? 1 : 0,
          weakSector: finite(secAbv50) && secAbv50 < 40 ? 1 : 0,
          negEarnings: fund.negEarnings ? 1 : 0,
          highPledge: finite(fund.pledgePct) && fund.pledgePct >= 15 ? 1 : 0,
          overheadRes: overheadDistPct >= 0.5 && overheadDistPct <= 6 ? 1 : 0,
          distDays: dist20 >= 4 ? 1 : 0,
          weakBreadth: finite(mktBreadth) && mktBreadth < 40 ? 1 : 0,
          exhaustion: ret63 > 45 && baseWidth10 > 10 ? 1 : 0,
        };
        const vec = [
          1 - clv,
          clamp(Math.log(Math.max(0.2, 2.0 / Math.max(rvol, 0.25))), -1.5, 2.5),
          clamp(gapPct, -5, 10) / 5,
          clamp(ext50, -5, 40) / 20,
          clamp(baseWidth10, 0, 30) / 15,
          clamp(failAttempts, 0, 5) / 3,
          clamp(-ret21, -25, 25) / 15,
          flags.weakSector,
          flags.negEarnings,
          flags.highPledge,
          flags.overheadRes,
          clamp(dist20, 0, 8) / 4,
          finite(mktBreadth) ? clamp((50 - mktBreadth) / 25, -1.5, 2) : 0,
          clamp((ret63 - 30) / 30, -1, 2),
        ];
        const baselineRuleCount = FACTORS.reduce((s, f) => s + flags[f.key], 0);
        const baselineProb = clamp(0.18 + baselineRuleCount * 0.06, 0.1, 0.9);

        // Strictly completed 5-session outcome (null if within tail < 5 bars)
        let fail = null;
        if (i + 5 < n) {
          fail = 0;
          for (let k = 1; k <= 5; k++) {
            if (a[i + k][4] < pivot * 0.99 || (k === 5 && a[i + 5][4] < close * 0.985)) {
              fail = 1;
              break;
            }
          }
        }
        const regimeLabel = !finite(mktBreadth) ? 'Unknown' : mktBreadth >= 55 ? 'Strong (>55%)' : mktBreadth >= 38 ? 'Mixed (38-55%)' : 'Weak (<38%)';
        out.push({ symbol: sym, date: b[0], pivot, close, flags, vec, baselineRuleCount, baselineProb, fail, regimeLabel });
      }
    }
    return out.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.symbol.localeCompare(y.symbol)));
  }

  function aucScore(preds, y) {
    if (!preds.length) return null;
    const idx = preds.map((_, i) => i).sort((a, b) => preds[a] - preds[b]);
    const rank = Array(preds.length);
    for (let i = 0; i < idx.length;) {
      let j = i;
      while (j + 1 < idx.length && preds[idx[j + 1]] === preds[idx[i]]) j++;
      for (let k = i; k <= j; k++) rank[idx[k]] = (i + j) / 2 + 1;
      i = j + 1;
    }
    let pos = 0, sumPos = 0;
    for (let i = 0; i < y.length; i++) if (y[i] === 1) { pos++; sumPos += rank[i]; }
    const neg = y.length - pos;
    return pos && neg ? (sumPos - (pos * (pos + 1)) / 2) / (pos * neg) : null;
  }

  function fitLogistic(X, y, { iters = 350, lr = 0.35, ridge = 0.05 } = {}) {
    const n = X.length, k = X[0].length;
    const mu = Array(k).fill(0), sd = Array(k).fill(0);
    for (const r of X) for (let j = 0; j < k; j++) mu[j] += r[j] / n;
    for (const r of X) for (let j = 0; j < k; j++) sd[j] += (r[j] - mu[j]) ** 2 / n;
    for (let j = 0; j < k; j++) sd[j] = Math.sqrt(sd[j]) || 1;
    const Z = X.map(r => r.map((v, j) => (v - mu[j]) / sd[j]));
    const baseRate = clamp(y.reduce((s, v) => s + v, 0) / n, 0.02, 0.98);
    let b = Math.log(baseRate / (1 - baseRate));
    const w = Array(k).fill(0);
    for (let t = 0; t < iters; t++) {
      let gb = 0;
      const gw = Array(k).fill(0);
      for (let r = 0; r < n; r++) {
        let z = b;
        for (let j = 0; j < k; j++) z += w[j] * Z[r][j];
        const err = sigmoid(z) - y[r];
        gb += err;
        for (let j = 0; j < k; j++) gw[j] += err * Z[r][j];
      }
      b -= (lr * gb) / n;
      for (let j = 0; j < k; j++) w[j] -= lr * (gw[j] / n + ridge * w[j]);
    }
    return { w, b, mu, sd, baseRate };
  }

  function predictLogistic(model, vec) {
    let z = model.b;
    for (let j = 0; j < vec.length; j++) z += model.w[j] * ((vec[j] - model.mu[j]) / model.sd[j]);
    return sigmoid(z);
  }

  function evaluateClassification(probs, labels, threshold = 0.5) {
    let tp = 0, fp = 0, tn = 0, fn = 0;
    for (let i = 0; i < probs.length; i++) {
      const pred = probs[i] >= threshold ? 1 : 0;
      if (pred === 1 && labels[i] === 1) tp++;
      else if (pred === 1 && labels[i] === 0) fp++;
      else if (pred === 0 && labels[i] === 0) tn++;
      else fn++;
    }
    return {
      precision: tp + fp > 0 ? round((tp / (tp + fp)) * 100, 1) : null,
      recall: tp + fn > 0 ? round((tp / (tp + fn)) * 100, 1) : null,
      falsePositiveRate: fp + tn > 0 ? round((fp / (fp + tn)) * 100, 1) : null,
      accuracy: probs.length ? round(((tp + tn) / probs.length) * 100, 1) : null,
    };
  }

  function buildCalibrationBins(probs, labels) {
    const sorted = probs.map((p, i) => ({ p, y: labels[i] })).sort((a, b) => a.p - b.p);
    const bins = [];
    const kBins = 5;
    for (let b = 0; b < kBins; b++) {
      const lo = Math.floor((b * sorted.length) / kBins);
      const hi = Math.floor(((b + 1) * sorted.length) / kBins);
      const slice = sorted.slice(lo, hi);
      if (!slice.length) continue;
      bins.push({
        bin: `Q${b + 1} (${round(slice[0].p * 100, 0)}–${round(slice.at(-1).p * 100, 0)}%)`,
        n: slice.length,
        avgPredictedPct: round((slice.reduce((s, x) => s + x.p, 0) / slice.length) * 100, 1),
        actualFailurePct: round((slice.reduce((s, x) => s + x.y, 0) / slice.length) * 100, 1),
      });
    }
    return bins;
  }

  /**
   * Out-of-sample walk-forward trainer & rule-baseline benchmark gate.
   */
  function validateOutOfSample(events, { trainShare = 0.65, embargoDays = 7 } = {}) {
    const mature = (Array.isArray(events) ? events : []).filter(e => e.fail === 0 || e.fail === 1);
    if (mature.length < 80) {
      return {
        ok: false,
        productionEnabled: false,
        verdict: `Insufficient sample (${mature.length} completed breakouts; need >= 80 for train/test walk-forward).`,
        sampleSize: mature.length,
      };
    }
    const cutDate = mature[Math.floor(mature.length * trainShare)].date;
    const trainLimitMs = dayNum(cutDate) - embargoDays;
    const train = mature.filter(e => dayNum(e.date) < trainLimitMs);
    const test = mature.filter(e => e.date >= cutDate);
    if (train.length < 50 || test.length < 25) {
      return {
        ok: false,
        productionEnabled: false,
        verdict: `Split too small (train=${train.length}, test=${test.length}). Excluded from production ranking.`,
        sampleSize: mature.length,
      };
    }

    const model = fitLogistic(train.map(e => e.vec), train.map(e => e.fail));
    const testProbs = test.map(e => predictLogistic(model, e.vec));
    const baseProbs = test.map(e => e.baselineProb);
    const yTest = test.map(e => e.fail);

    const aucModel = aucScore(testProbs, yTest);
    const aucBaseline = aucScore(baseProbs, yTest);
    const brierModel = testProbs.reduce((s, p, i) => s + (p - yTest[i]) ** 2, 0) / testProbs.length;
    const brierBaseline = baseProbs.reduce((s, p, i) => s + (p - yTest[i]) ** 2, 0) / baseProbs.length;
    const clsStats = evaluateClassification(testProbs, yTest, 0.5);
    const calibration = buildCalibrationBins(testProbs, yTest);

    // Performance by market condition in test period
    const byRegimeMap = new Map();
    test.forEach((e, idx) => {
      const k = e.regimeLabel || 'Unknown';
      if (!byRegimeMap.has(k)) byRegimeMap.set(k, { probs: [], base: [], y: [] });
      const b = byRegimeMap.get(k);
      b.probs.push(testProbs[idx]);
      b.base.push(baseProbs[idx]);
      b.y.push(yTest[idx]);
    });
    const byRegime = [...byRegimeMap.entries()].map(([regime, obj]) => ({
      regime,
      n: obj.y.length,
      actualFailRatePct: round((obj.y.reduce((s, v) => s + v, 0) / obj.y.length) * 100, 1),
      modelAuc: round(aucScore(obj.probs, obj.y), 3),
      baselineAuc: round(aucScore(obj.base, obj.y), 3),
    }));

    // Individual historical failure rates per factor across mature dataset
    const baselineOverall = (mature.reduce((s, e) => s + e.fail, 0) / mature.length) * 100;
    const factorRelationships = FACTORS.map((f, j) => {
      const withFlag = mature.filter(e => e.flags[f.key] === 1);
      const withoutFlag = mature.filter(e => e.flags[f.key] === 0);
      const withFailPct = withFlag.length ? round((withFlag.reduce((s, e) => s + e.fail, 0) / withFlag.length) * 100, 1) : null;
      const withoutFailPct = withoutFlag.length ? round((withoutFlag.reduce((s, e) => s + e.fail, 0) / withoutFlag.length) * 100, 1) : null;
      return {
        key: f.key,
        label: f.label,
        nTriggered: withFlag.length,
        failureRateWhenPresentPct: withFailPct,
        failureRateWhenAbsentPct: withoutFailPct,
        liftPp: (withFailPct !== null && withoutFailPct !== null) ? round(withFailPct - withoutFailPct, 1) : null,
        modelWeight: round(model.w[j], 3),
      };
    }).sort((a, b) => (b.liftPp || -99) - (a.liftPp || -99));

    const beatsBaseline = aucModel !== null && aucBaseline !== null && aucModel >= 0.56 && (aucModel - aucBaseline) >= 0.015 && brierModel <= brierBaseline + 0.01 && test.length >= 40;
    const verdict = beatsBaseline
      ? `Model passed OOS gate (OOS AUC ${round(aucModel, 3)} vs Rule Baseline ${round(aucBaseline, 3)} on n=${test.length} test breakouts).`
      : `Model EXCLUDED from production ranking — failed to materially outperform simple rule baseline out-of-sample (Model AUC ${round(aucModel, 3)} vs Rule Baseline ${round(aucBaseline, 3)}, Brier ${round(brierModel, 3)} vs ${round(brierBaseline, 3)}, test n=${test.length}). Using rule-based risk flags only.`;

    return {
      ok: true,
      productionEnabled: beatsBaseline,
      verdict,
      trainPeriod: `${train[0].date} → ${train.at(-1).date}`,
      testPeriod: `${test[0].date} → ${test.at(-1).date}`,
      trainN: train.length,
      testN: test.length,
      sampleSize: mature.length,
      baselineFailureRatePct: round(baselineOverall, 1),
      aucModel: round(aucModel, 3),
      aucBaseline: round(aucBaseline, 3),
      brierModel: round(brierModel, 4),
      brierBaseline: round(brierBaseline, 4),
      ...clsStats,
      calibration,
      byRegime,
      factorRelationships,
      model,
    };
  }

  function scoreCandidate(event, validation) {
    const activeFlags = FACTORS.filter(f => event?.flags?.[f.key] === 1).map(f => f.label);
    const ruleRiskLevel = activeFlags.length >= 5 ? 'HIGH' : activeFlags.length >= 3 ? 'MODERATE' : 'LOW';
    if (!validation?.productionEnabled) {
      return {
        symbol: event?.symbol || '',
        ruleRiskLevel,
        triggeredCount: activeFlags.length,
        activeFlags,
        calibratedProbPct: null,
        note: 'ML probability omitted (model did not clear OOS rule-baseline benchmark). Showing triggered factual risk factors only.',
      };
    }
    const prob = predictLogistic(validation.model, event.vec);
    return {
      symbol: event?.symbol || '',
      ruleRiskLevel,
      triggeredCount: activeFlags.length,
      activeFlags,
      calibratedProbPct: round(prob * 100, 1),
      note: 'Calibrated out-of-sample model risk estimate (historical relationship, not a guarantee).',
    };
  }

  return {
    REVISION: 't1-false-breakout-r1',
    FACTORS,
    extractEvents,
    validateOutOfSample,
    scoreCandidate,
  };
});
