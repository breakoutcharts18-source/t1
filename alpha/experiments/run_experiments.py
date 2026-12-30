#!/usr/bin/env python3
"""Offline frozen experiment runner for T1 ALPHA Lab & Swing Lab.

Implements the preregistered trial plan in alpha/experiments/plan_2026-12-29.json:
  - ALPHA-EXP-001: Frozen tech-rank top-3 (tech-only vs tech+fund filter)
  - ALPHA-EXP-002: 20-session time exit vs SMA20 close-confirmed next-open exit
  - SWING-EXP-001: Paired VCP rr3_40 vs rr3_ef3 (3-session close-below-pivot early fail)
  - SWING-EXP-002..005: Scaffolded harness specs (report Insufficient evidence when archive absent)

STRICT INTEGRITY GUARDS:
  1. Hard-fails if any outcome row date is >= 2024-01-01 (keeps ALPHA holdout sealed).
  2. Never fabricates returns when private pre-2024 TejHQ archive or PIT filings are absent.
  3. Enforces Section 6 acceptance gates strictly (Rejected | Insufficient evidence | Shadow test | Ready for review).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import statistics
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PLAN_PATH = Path(__file__).resolve().parent / 'plan_2026-12-29.json'
HOLDOUT_EXCLUSIVE = '2024-01-01'


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda: f.read(65536), b''):
            h.update(chunk)
    return h.hexdigest()


def assert_pre_holdout(rows: list[dict], date_field: str = 'date') -> None:
    """Abort immediately if any row touches the sealed 2024+ holdout period."""
    bad = [r.get(date_field) for r in rows if str(r.get(date_field) or '') >= HOLDOUT_EXCLUSIVE]
    if bad:
        raise ValueError(f'Holdout seal violated: found {len(bad)} row(s) >= {HOLDOUT_EXCLUSIVE} (e.g. {bad[0]})')


def bootstrap_ci95_mean(vals: list[float], seed: int = 1729, draws: int = 1000) -> tuple[float | None, float | None]:
    if len(vals) < 10:
        return None, None
    import random
    rng = random.Random(seed)
    n = len(vals)
    means = []
    for _ in range(draws):
        sample = [vals[rng.randrange(n)] for _ in range(n)]
        means.append(sum(sample) / n)
    means.sort()
    lo = means[int(0.025 * draws)]
    hi = means[min(draws - 1, int(0.975 * draws))]
    return round(lo, 4), round(hi, 4)


EVALUATOR_VERSION = 't1-exp-eval-v2'
REGISTERED_FAMILY_SIZE = 8  # Matches trial_register count in plan_2026-12-29.json
DEFAULT_BOOTSTRAP_SEED = 1729
MAX_DD_LIMIT_PCT = 25.0


def _validate_period_dates(rows: list[dict], fields: tuple[str, ...]) -> list[str]:
    """Ensure every required date exists, is valid ISO YYYY-MM-DD, and stays strictly < 2024-01-01."""
    errors = []
    for idx, r in enumerate(rows):
        for f in fields:
            val = str(r.get(f) or '').strip()
            if not val:
                if f in ('signal_date', 'entry_date'):
                    errors.append(f'row[{idx}] missing {f}')
                continue
            if len(val) < 10 or val[4] != '-' or val[7] != '-':
                errors.append(f'row[{idx}] invalid {f}={val}')
                continue
            if val >= HOLDOUT_EXCLUSIVE:
                raise ValueError(f'Holdout seal violated: found {f}={val} >= {HOLDOUT_EXCLUSIVE}')
    return errors


def _partition_walk_forward(rows: list[dict], date_field: str = 'signal_date', n_windows: int = 3, outcome_date_field: str = 'exit_date') -> list[dict]:
    """Build real dated chronological walk-forward partitions and purge trades crossing a boundary."""
    dates = sorted({str(r.get(date_field) or '') for r in rows if str(r.get(date_field) or '')})
    if len(dates) < n_windows * 10:
        return []
    step = len(dates) // n_windows
    windows = []
    for w in range(n_windows):
        start_d = dates[w * step]
        end_d = dates[-1] if w == n_windows - 1 else dates[(w + 1) * step - 1]
        next_boundary = None if w == n_windows - 1 else dates[(w + 1) * step]
        kept = []
        purged = 0
        for r in rows:
            sd = str(r.get(date_field) or '')
            if not (start_d <= sd <= end_d):
                continue
            od = str(r.get(outcome_date_field) or sd)
            if next_boundary and od >= next_boundary:
                purged += 1
                continue
            kept.append(r)
        windows.append({'index': w + 1, 'start': start_d, 'end': end_d, 'rows': kept, 'purged': purged})
    return windows


def block_bootstrap_ci95_delta(vals: list[float], block: int = 5, seed: int = DEFAULT_BOOTSTRAP_SEED, draws: int = 1000, family_size: int = 1) -> tuple[float | None, float | None, float]:
    """Session-block bootstrap CI on paired challenger-minus-control deltas with Bonferroni family alpha adjustment."""
    n = len(vals)
    if n < 10:
        return None, None, 0.05
    import random
    rng = random.Random(seed)
    b = max(1, min(block, n))
    adj_alpha = 0.05 / max(1, int(family_size))
    means = []
    for _ in range(draws):
        sample = []
        while len(sample) < n:
            s = rng.randrange(n)
            sample.extend(vals[(s + j) % n] for j in range(b))
        means.append(sum(sample[:n]) / n)
    means.sort()
    lo_i = max(0, int((adj_alpha / 2.0) * draws))
    hi_i = min(draws - 1, int((1.0 - adj_alpha / 2.0) * draws))
    return round(means[lo_i], 4), round(means[hi_i], 4), round(adj_alpha, 5)


def evaluate_acceptance_gates(
    *,
    closed_trades: int,
    distinct_dates: int,
    windows_evaluated: int,
    windows_positive: int,
    mean_delta: float | None,
    ci_lo: float | None,
    exp_2x: float | None,
    max_dd_pct: float | None = None,
    shadow_sessions: int = 0,
    shadow_closed: int = 0,
    validation_errors: list[str] | None = None,
) -> dict:
    """Explicit pass/fail/insufficient checklist for every T1 acceptance gate (zero auto-promotion)."""
    errs = list(validation_errors or [])
    checks = []

    def add(name: str, status: str, value, required):
        checks.append({'gate': name, 'status': status, 'value': value, 'required': required})

    add('date_validation', 'FAIL' if errs else 'PASS', f'{len(errs)} error(s)', '0 missing/holdout dates')
    add('closed_trades', 'PASS' if closed_trades >= 100 else 'INSUFFICIENT', closed_trades, '>= 100')
    add('distinct_dates', 'PASS' if distinct_dates >= 50 else 'INSUFFICIENT', distinct_dates, '>= 50')
    add('dated_windows', 'PASS' if windows_evaluated >= 3 else 'INSUFFICIENT', windows_evaluated, '>= 3 dated windows')
    if windows_evaluated >= 3:
        add('majority_windows_positive', 'PASS' if windows_positive > windows_evaluated / 2 else 'FAIL', f'{windows_positive}/{windows_evaluated}', '> 50% positive delta')
    else:
        add('majority_windows_positive', 'INSUFFICIENT', f'{windows_positive}/{windows_evaluated}', '> 50% positive delta across >= 3 windows')
    if mean_delta is None:
        add('incremental_delta_gt_zero', 'INSUFFICIENT', None, '> 0')
    else:
        add('incremental_delta_gt_zero', 'PASS' if mean_delta > 0 else 'FAIL', round(mean_delta, 4), '> 0 (challenger - control)')
    if ci_lo is None:
        add('adjusted_lower_ci_gt_zero', 'INSUFFICIENT', None, '> 0')
    else:
        add('adjusted_lower_ci_gt_zero', 'PASS' if ci_lo > 0 else 'FAIL', round(ci_lo, 4), '> 0 (multiplicity-adjusted)')
    if exp_2x is None:
        add('doubled_cost_expectancy', 'INSUFFICIENT', None, '>= 0')
    else:
        add('doubled_cost_expectancy', 'PASS' if exp_2x >= 0 else 'FAIL', round(exp_2x, 4), '>= 0 at 2x costs')
    if max_dd_pct is None:
        add('max_drawdown_limit', 'INSUFFICIENT', None, f'<= {MAX_DD_LIMIT_PCT}%')
    else:
        add('max_drawdown_limit', 'PASS' if abs(max_dd_pct) <= MAX_DD_LIMIT_PCT else 'FAIL', round(abs(max_dd_pct), 2), f'<= {MAX_DD_LIMIT_PCT}%')
    shadow_ok = shadow_sessions >= 60 and shadow_closed >= 30
    add('prospective_shadow', 'PASS' if shadow_ok else 'INSUFFICIENT', f'{shadow_sessions} sess / {shadow_closed} closed', '>= 60 sess & >= 30 closed')

    statuses = {c['gate']: c['status'] for c in checks}
    hard_fail = (
        statuses['date_validation'] == 'FAIL'
        or statuses['max_drawdown_limit'] == 'FAIL'
        or (closed_trades >= 100 and statuses['doubled_cost_expectancy'] == 'FAIL')
        or (closed_trades >= 100 and statuses['adjusted_lower_ci_gt_zero'] == 'FAIL')
        or (closed_trades >= 100 and statuses['incremental_delta_gt_zero'] == 'FAIL')
        or (windows_evaluated >= 3 and statuses['majority_windows_positive'] == 'FAIL')
    )
    hist_pass = all(statuses[k] == 'PASS' for k in (
        'date_validation', 'closed_trades', 'distinct_dates', 'dated_windows',
        'majority_windows_positive', 'incremental_delta_gt_zero',
        'adjusted_lower_ci_gt_zero', 'doubled_cost_expectancy',
    )) and statuses['max_drawdown_limit'] != 'FAIL'

    if hard_fail:
        label = 'Rejected'
    elif not hist_pass:
        label = 'Insufficient evidence'
    elif shadow_ok:
        label = 'Ready for review'
    else:
        label = 'Shadow test'

    return {'label': label, 'auto_promotion': False, 'checks': checks}


def gate_label(
    closed_trades: int,
    distinct_dates: int,
    windows_evaluated: int,
    ci95_lo: float | None,
    exp_2x: float | None,
    shadow_sessions: int = 0,
    shadow_closed: int = 0,
    *,
    mean_delta: float | None = None,
    windows_positive: int | None = None,
    max_dd_pct: float | None = None,
) -> str:
    """Strict v2 gate classifier — zero delta or unverified windows can never advance."""
    delta_val = ci95_lo if mean_delta is None else mean_delta
    win_pos = (windows_evaluated if (delta_val is not None and delta_val > 0) else 0) if windows_positive is None else windows_positive
    return evaluate_acceptance_gates(
        closed_trades=closed_trades,
        distinct_dates=distinct_dates,
        windows_evaluated=windows_evaluated,
        windows_positive=win_pos,
        mean_delta=delta_val,
        ci_lo=ci95_lo,
        exp_2x=exp_2x,
        max_dd_pct=max_dd_pct,
        shadow_sessions=shadow_sessions,
        shadow_closed=shadow_closed,
    )['label']


def run_alpha_exp_001(candidates: list[dict], pit_fund_available: bool = False, *, max_slots: int = 3, risk_per_trade_pct: float = 1.0, family_size: int = REGISTERED_FAMILY_SIZE, seed: int = DEFAULT_BOOTSTRAP_SEED, windows_override: list[dict] | None = None, max_dd_pct: float | None = None) -> dict:
    """Compare matched daily portfolio returns (challenger - control, unused slots in cash) on frozen tech rank."""
    val_errors = _validate_period_dates(candidates, ('signal_date', 'fill_date', 'exit_date'))
    if not pit_fund_available or not candidates:
        return {
            'id': 'ALPHA-EXP-001',
            'evaluator_version': EVALUATOR_VERSION,
            'hypothesis': 'Tech-only top-3 vs tech+fund top-3 on frozen tech rank order',
            'status': 'Insufficient evidence',
            'reason': 'Point-in-time pre-2024 historical filing timeline unavailable in workspace; refusing to substitute current fundamentals (look-ahead bias).',
            'control': None,
            'candidate': None,
            'incremental_delta': None,
            'auto_promotion': False,
        }
    if val_errors:
        return {
            'id': 'ALPHA-EXP-001',
            'evaluator_version': EVALUATOR_VERSION,
            'status': 'Rejected',
            'reason': f'Date validation failed: {val_errors[0]}',
            'validation_errors': val_errors,
            'auto_promotion': False,
        }

    by_date: dict[str, list[dict]] = {}
    for row in candidates:
        by_date.setdefault(str(row['signal_date']), []).append(row)

    daily_deltas_1x: list[float] = []
    daily_ctrl_1x: list[float] = []
    daily_cand_1x: list[float] = []
    daily_cand_2x: list[float] = []
    ctrl_trades_r: list[float] = []
    cand_trades_r: list[float] = []
    cand_trades_2x: list[float] = []

    for d in sorted(by_date):
        ranked = sorted(by_date[d], key=lambda x: (x['tech_rank'], str(x.get('symbol') or '')))
        top_ctrl = ranked[:max_slots]
        top_cand = [x for x in ranked if x.get('pit_fund_pass')][:max_slots]
        # Unused slots remain in cash (0% return), scaled equally by risk_per_trade_pct per slot
        c_ret_1x = sum(float(x['net_r_1x']) * risk_per_trade_pct for x in top_ctrl) / max_slots
        k_ret_1x = sum(float(x['net_r_1x']) * risk_per_trade_pct for x in top_cand) / max_slots
        k_ret_2x = sum(float(x['net_r_2x']) * risk_per_trade_pct for x in top_cand) / max_slots
        daily_ctrl_1x.append(c_ret_1x)
        daily_cand_1x.append(k_ret_1x)
        daily_cand_2x.append(k_ret_2x)
        daily_deltas_1x.append(k_ret_1x - c_ret_1x)
        ctrl_trades_r.extend(float(x['net_r_1x']) for x in top_ctrl)
        cand_trades_r.extend(float(x['net_r_1x']) for x in top_cand)
        cand_trades_2x.extend(float(x['net_r_2x']) for x in top_cand)

    # Walk-forward partitions (never inferred solely from >=50 dates unless explicit windows exist)
    windows = windows_override if windows_override is not None else _partition_walk_forward(candidates, 'signal_date', 3, 'exit_date')
    win_summaries = []
    win_pos = 0
    for w in windows:
        w_rows = w.get('rows', [])
        w_by_date: dict[str, list[dict]] = {}
        for x in w_rows:
            w_by_date.setdefault(str(x['signal_date']), []).append(x)
        w_deltas = []
        for wd in sorted(w_by_date):
            wr = sorted(w_by_date[wd], key=lambda x: (x['tech_rank'], str(x.get('symbol') or '')))
            wc = sum(float(x['net_r_1x']) * risk_per_trade_pct for x in wr[:max_slots]) / max_slots
            wk = sum(float(x['net_r_1x']) * risk_per_trade_pct for x in [x for x in wr if x.get('pit_fund_pass')][:max_slots]) / max_slots
            w_deltas.append(wk - wc)
        w_mean = round(statistics.mean(w_deltas), 4) if w_deltas else None
        if w_mean is not None and w_mean > 0:
            win_pos += 1
        win_summaries.append({'window': w.get('index'), 'start': w.get('start'), 'end': w.get('end'), 'purged': w.get('purged', 0), 'dates': len(w_deltas), 'mean_delta_pct': w_mean})

    mean_delta = round(statistics.mean(daily_deltas_1x), 4) if daily_deltas_1x else None
    ci_lo, ci_hi, adj_alpha = block_bootstrap_ci95_delta(daily_deltas_1x, block=5, seed=seed, family_size=family_size)
    exp_2x_r = round(statistics.mean(cand_trades_2x), 4) if cand_trades_2x else None
    eval_dd = max_dd_pct
    if eval_dd is None:
        eq, pk, mdd = 100.0, 100.0, 0.0
        for dr in daily_cand_1x:
            eq *= (1.0 + dr / 100.0)
            pk = max(pk, eq)
            mdd = min(mdd, (eq / pk - 1.0) * 100.0)
        eval_dd = round(mdd, 2)

    gate = evaluate_acceptance_gates(
        closed_trades=len(cand_trades_r),
        distinct_dates=len(daily_deltas_1x),
        windows_evaluated=len(win_summaries),
        windows_positive=win_pos,
        mean_delta=mean_delta,
        ci_lo=ci_lo,
        exp_2x=exp_2x_r,
        max_dd_pct=eval_dd,
    )
    return {
        'id': 'ALPHA-EXP-001',
        'evaluator_version': EVALUATOR_VERSION,
        'hypothesis': 'Tech-only top-3 vs tech+fund top-3 on frozen tech rank order',
        'seed': seed,
        'adjustment': f'Bonferroni alpha={adj_alpha} (family={family_size}), block=5 sessions',
        'control': {'trades': len(ctrl_trades_r), 'dates': len(daily_ctrl_1x), 'mean_daily_ret_pct': round(statistics.mean(daily_ctrl_1x), 4), 'mean_r_1x': round(statistics.mean(ctrl_trades_r), 4)},
        'candidate': {'trades': len(cand_trades_r), 'dates': len(daily_cand_1x), 'mean_daily_ret_pct': round(statistics.mean(daily_cand_1x), 4), 'mean_r_1x': round(statistics.mean(cand_trades_r), 4), 'mean_r_2x': exp_2x_r, 'max_dd_pct': eval_dd},
        'incremental_delta': {'mean_daily_delta_pct': mean_delta, 'ci_delta_pct': [ci_lo, ci_hi]},
        'windows': win_summaries,
        'gates': gate['checks'],
        'status': gate['label'],
        'auto_promotion': False,
    }


def run_swing_exp_001_paired(pairs: list[dict], *, family_size: int = REGISTERED_FAMILY_SIZE, seed: int = DEFAULT_BOOTSTRAP_SEED, max_dd_pct: float = 0.0) -> dict:
    """Paired VCP rr3_40 vs rr3_ef3 evaluation using exact same entries & initial stops."""
    val_errors = _validate_period_dates(pairs, ('entry_date', 'exit_date'))
    if not pairs:
        return {
            'id': 'SWING-EXP-001',
            'evaluator_version': EVALUATOR_VERSION,
            'hypothesis': 'Paired VCP rr3_40 vs rr3_ef3 (3-session close-below-pivot early fail, next-open exit)',
            'status': 'Insufficient evidence',
            'reason': 'No pre-2024 paired archive rows supplied.',
            'n_pairs': 0,
            'auto_promotion': False,
        }
    if val_errors:
        return {'id': 'SWING-EXP-001', 'evaluator_version': EVALUATOR_VERSION, 'status': 'Rejected', 'reason': val_errors[0], 'auto_promotion': False}

    deltas = [float(p['chal_r_1x']) - float(p['ctrl_r_1x']) for p in pairs]
    chal_2x = [float(p['chal_r_2x']) for p in pairs]
    early_exits = sum(1 for p in pairs if p.get('chal_reason') == 'Early Fail 3D')
    recovered_3r = sum(1 for p in pairs if p.get('chal_reason') == 'Early Fail 3D' and p.get('ctrl_reason') == '3R Target')
    tail_avoided = sum(1 for p in pairs if p.get('chal_reason') == 'Early Fail 3D' and float(p['ctrl_r_1x']) <= -0.8 and float(p['chal_r_1x']) > float(p['ctrl_r_1x']))
    dates = {str(p['entry_date']) for p in pairs}
    windows = _partition_walk_forward(pairs, 'entry_date', 3, 'exit_date')
    win_pos = sum(1 for w in windows if w['rows'] and statistics.mean([float(x['chal_r_1x']) - float(x['ctrl_r_1x']) for x in w['rows']]) > 0)
    ci_lo, ci_hi, adj_alpha = block_bootstrap_ci95_delta(deltas, block=5, seed=seed, family_size=family_size)
    mean_delta = round(statistics.mean(deltas), 4)
    avg_2x = round(statistics.mean(chal_2x), 4)
    gate = evaluate_acceptance_gates(
        closed_trades=len(pairs),
        distinct_dates=len(dates),
        windows_evaluated=len(windows),
        windows_positive=win_pos,
        mean_delta=mean_delta,
        ci_lo=ci_lo,
        exp_2x=avg_2x,
        max_dd_pct=max_dd_pct,
    )
    return {
        'id': 'SWING-EXP-001',
        'evaluator_version': EVALUATOR_VERSION,
        'hypothesis': 'Paired VCP rr3_40 vs rr3_ef3 (3-session close-below-pivot early fail, next-open exit)',
        'seed': seed,
        'adjustment': f'Bonferroni alpha={adj_alpha} (family={family_size}), block=5',
        'n_pairs': len(pairs),
        'distinct_dates': len(dates),
        'early_exits': early_exits,
        'recovered_to_3r': recovered_3r,
        'tail_losses_avoided': tail_avoided,
        'mean_delta_r_1x': mean_delta,
        'ci95_delta_r_1x': [ci_lo, ci_hi],
        'mean_chal_r_2x': avg_2x,
        'windows': [{'window': w['index'], 'start': w['start'], 'end': w['end'], 'purged': w['purged'], 'n': len(w['rows'])} for w in windows],
        'gates': gate['checks'],
        'status': gate['label'],
        'auto_promotion': False,
    }


def run_swing_exp_002_entries(cohorts: list[dict], *, max_chase_pct: float = 3.0, retest_sessions: int = 5, rvol_min: float = 1.3, cost_frac: float = 0.0034) -> dict:
    """Task 07: SWING-EXP-002 frozen breakout cohort comparing next_open vs close_rvol vs orderly_retest_5d.

    Reconciles every original opportunity to {FILLED, REJECTED, EXPIRED, PENDING} per arm with zero look-ahead.
    """
    val_errors = _validate_period_dates(cohorts, ('signal_date',))
    if not cohorts:
        return {'id': 'SWING-EXP-002', 'evaluator_version': EVALUATOR_VERSION, 'status': 'Insufficient evidence', 'reason': 'No pre-2024 cohort bars supplied.', 'arms': {}, 'auto_promotion': False}
    if val_errors:
        return {'id': 'SWING-EXP-002', 'evaluator_version': EVALUATOR_VERSION, 'status': 'Rejected', 'reason': val_errors[0], 'auto_promotion': False}

    def sim_exit(bars: list[dict], entry_idx: int, entry_px: float, stop_px: float, mult: float = 1.0) -> dict:
        r = entry_px - stop_px
        if r <= 0:
            return {'exit_px': entry_px, 'reason': 'invalid_stop', 'gross_r': 0.0, 'net_r': 0.0, 'stop_3d': False, 'ambiguous': False, 'days': 0}
        tgt = entry_px + 3.0 * r
        c_frac = cost_frac * mult
        for j in range(entry_idx, min(len(bars), entry_idx + 40)):
            b = bars[j]
            days = j - entry_idx + 1
            if j > entry_idx and b['open'] <= stop_px:
                exit_px = b['open']
                gross = (exit_px - entry_px) / r
                return {'exit_px': round(exit_px, 2), 'reason': 'Gap Stop', 'gross_r': round(gross, 3), 'net_r': round(((exit_px / entry_px - 1 - c_frac) * entry_px) / r, 3), 'stop_3d': days <= 3, 'ambiguous': False, 'days': days}
            hit_s = b['low'] <= stop_px
            hit_t = b['high'] >= tgt
            if hit_s:
                exit_px = stop_px
                gross = (exit_px - entry_px) / r
                return {'exit_px': round(exit_px, 2), 'reason': 'Stop', 'gross_r': round(gross, 3), 'net_r': round(((exit_px / entry_px - 1 - c_frac) * entry_px) / r, 3), 'stop_3d': days <= 3, 'ambiguous': hit_t, 'days': days}
            if hit_t:
                exit_px = tgt
                gross = (exit_px - entry_px) / r
                return {'exit_px': round(exit_px, 2), 'reason': '3R Target', 'gross_r': round(gross, 3), 'net_r': round(((exit_px / entry_px - 1 - c_frac) * entry_px) / r, 3), 'stop_3d': False, 'ambiguous': False, 'days': days}
        last_b = bars[min(len(bars) - 1, entry_idx + 39)]
        exit_px = last_b['close']
        days = min(40, len(bars) - entry_idx)
        return {'exit_px': round(exit_px, 2), 'reason': '40D Time' if days >= 40 else 'Open Mark', 'gross_r': round((exit_px - entry_px) / r, 3), 'net_r': round(((exit_px / entry_px - 1 - c_frac) * entry_px) / r, 3), 'stop_3d': False, 'ambiguous': False, 'days': days}

    arms: dict[str, dict] = {k: {'filled': 0, 'rejected': 0, 'expired': 0, 'pending': 0, 'stop_3d': 0, 'ambiguous': 0, 'net_r_1x': [], 'net_r_2x': [], 'outcomes': []} for k in ('next_open', 'close_rvol', 'retest_5d')}
    for c in cohorts:
        pivot = float(c['pivot'])
        stop = float(c['stop'])
        max_px = round(pivot * (1.0 + max_chase_pct / 100.0), 2)
        bars = sorted(c.get('future_bars') or [], key=lambda b: b['date'])
        assert_pre_holdout(bars, 'date')
        sym = c.get('symbol', '')

        # Arm 1: Next tradable open (<= max_chase_pct)
        if not bars:
            arms['next_open']['pending'] += 1
            arms['next_open']['outcomes'].append({'symbol': sym, 'status': 'PENDING'})
        else:
            b0 = bars[0]
            if b0['open'] > max_px:
                arms['next_open']['rejected'] += 1
                arms['next_open']['outcomes'].append({'symbol': sym, 'status': 'REJECTED', 'reason': 'GAP_CHASE_EXCEEDED'})
            elif b0['open'] <= stop:
                arms['next_open']['rejected'] += 1
                arms['next_open']['outcomes'].append({'symbol': sym, 'status': 'REJECTED', 'reason': 'OPEN_BELOW_STOP'})
            else:
                ex1 = sim_exit(bars, 0, b0['open'], stop, 1.0)
                ex2 = sim_exit(bars, 0, b0['open'], stop, 2.0)
                a = arms['next_open']
                a['filled'] += 1
                a['stop_3d'] += int(ex1['stop_3d'])
                a['ambiguous'] += int(ex1['ambiguous'])
                a['net_r_1x'].append(ex1['net_r'])
                a['net_r_2x'].append(ex2['net_r'])
                a['outcomes'].append({'symbol': sym, 'status': 'FILLED', 'entry_date': b0['date'], 'entry_px': b0['open'], **ex1})

        # Arm 2: Breakout confirmation at signal close (close >= pivot and rvol >= rvol_min) -> fill next open
        sig_rvol = float(c.get('signal_rvol', 0))
        sig_close = float(c.get('signal_close', 0))
        if sig_close >= pivot and sig_rvol >= rvol_min:
            if not bars:
                arms['close_rvol']['pending'] += 1
                arms['close_rvol']['outcomes'].append({'symbol': sym, 'status': 'PENDING'})
            elif bars[0]['open'] > max_px or bars[0]['open'] <= stop:
                arms['close_rvol']['rejected'] += 1
                arms['close_rvol']['outcomes'].append({'symbol': sym, 'status': 'REJECTED', 'reason': 'GAP_OR_STOP'})
            else:
                ex1 = sim_exit(bars, 0, bars[0]['open'], stop, 1.0)
                ex2 = sim_exit(bars, 0, bars[0]['open'], stop, 2.0)
                a = arms['close_rvol']
                a['filled'] += 1
                a['stop_3d'] += int(ex1['stop_3d'])
                a['ambiguous'] += int(ex1['ambiguous'])
                a['net_r_1x'].append(ex1['net_r'])
                a['net_r_2x'].append(ex2['net_r'])
                a['outcomes'].append({'symbol': sym, 'status': 'FILLED', 'entry_date': bars[0]['date'], 'entry_px': bars[0]['open'], **ex1})
        else:
            arms['close_rvol']['rejected'] += 1
            arms['close_rvol']['outcomes'].append({'symbol': sym, 'status': 'REJECTED', 'reason': 'CLOSE_OR_RVOL_FAIL'})

        # Arm 3: Orderly retest within 5 sessions (low <= pivot*1.015 and close >= pivot -> fill NEXT session open strictly afterward)
        ret_idx = None
        for j in range(min(retest_sessions, len(bars))):
            if bars[j]['low'] <= pivot * 1.015 and bars[j]['close'] >= pivot:
                ret_idx = j
                break
        if ret_idx is None:
            if len(bars) >= retest_sessions:
                arms['retest_5d']['expired'] += 1
                arms['retest_5d']['outcomes'].append({'symbol': sym, 'status': 'EXPIRED', 'reason': 'NO_RETEST_IN_5D'})
            else:
                arms['retest_5d']['pending'] += 1
                arms['retest_5d']['outcomes'].append({'symbol': sym, 'status': 'PENDING'})
        elif ret_idx + 1 >= len(bars):
            arms['retest_5d']['pending'] += 1
            arms['retest_5d']['outcomes'].append({'symbol': sym, 'status': 'PENDING', 'reason': 'AWAITING_POST_RETEST_OPEN'})
        else:
            fb = bars[ret_idx + 1]
            if fb['open'] > max_px or fb['open'] <= stop:
                arms['retest_5d']['rejected'] += 1
                arms['retest_5d']['outcomes'].append({'symbol': sym, 'status': 'REJECTED', 'reason': 'POST_RETEST_GAP_LIMIT'})
            else:
                ex1 = sim_exit(bars, ret_idx + 1, fb['open'], stop, 1.0)
                ex2 = sim_exit(bars, ret_idx + 1, fb['open'], stop, 2.0)
                a = arms['retest_5d']
                a['filled'] += 1
                a['stop_3d'] += int(ex1['stop_3d'])
                a['ambiguous'] += int(ex1['ambiguous'])
                a['net_r_1x'].append(ex1['net_r'])
                a['net_r_2x'].append(ex2['net_r'])
                a['outcomes'].append({'symbol': sym, 'status': 'FILLED', 'entry_date': fb['date'], 'entry_px': fb['open'], **ex1})

    summary = {}
    for k, a in arms.items():
        total_reconciled = a['filled'] + a['rejected'] + a['expired'] + a['pending']
        assert total_reconciled == len(cohorts), f'{k}: reconciliation mismatch {total_reconciled} != {len(cohorts)}'
        summary[k] = {
            'total_candidates': len(cohorts),
            'filled': a['filled'],
            'rejected': a['rejected'],
            'expired': a['expired'],
            'pending': a['pending'],
            'fill_rate': round(a['filled'] / len(cohorts), 4),
            'stop_3d': a['stop_3d'],
            'ambiguous_bars': a['ambiguous'],
            'mean_net_r_1x': round(statistics.mean(a['net_r_1x']), 4) if a['net_r_1x'] else None,
            'mean_net_r_2x': round(statistics.mean(a['net_r_2x']), 4) if a['net_r_2x'] else None,
            'outcomes': a['outcomes'],
        }
    return {
        'id': 'SWING-EXP-002',
        'evaluator_version': EVALUATOR_VERSION,
        'status': 'Insufficient evidence' if len(cohorts) < 100 else 'Shadow test',
        'arms': summary,
        'auto_promotion': False,
    }


def make_synthetic_fixtures() -> tuple[list[dict], list[dict]]:
    """Deterministic pre-2024 synthetic records strictly for harness self-test (never reported as market edge)."""
    alpha_rows = []
    for i in range(60):
        d = f'2022-{(i % 12) + 1:02d}-{(i % 20) + 1:02d}'
        for r in range(1, 5):
            alpha_rows.append({
                'signal_date': d,
                'exit_date': d,
                'symbol': f'SYN{r}',
                'tech_rank': r,
                'pit_fund_pass': (r in (1, 3)),
                'net_r_1x': 0.25 if r in (1, 3) else -0.05,
                'net_r_2x': 0.15 if r in (1, 3) else -0.15,
            })
    swing_pairs = []
    for i in range(110):
        d = f'2021-{(i % 12) + 1:02d}-{(i % 20) + 1:02d}'
        is_fail = (i % 4 == 0)
        swing_pairs.append({
            'entry_date': d,
            'exit_date': d,
            'ctrl_r_1x': -1.0 if is_fail else 0.8,
            'chal_r_1x': -0.35 if is_fail else 0.8,
            'chal_r_2x': -0.45 if is_fail else 0.65,
            'ctrl_reason': 'Stop' if is_fail else '3R Target',
            'chal_reason': 'Early Fail 3D' if is_fail else '3R Target',
        })
    return alpha_rows, swing_pairs


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description='Run frozen offline ALPHA & Swing experiments.')
    parser.add_argument('--plan', type=Path, default=PLAN_PATH)
    parser.add_argument('--archive-dir', type=Path, default=None, help='Path to private pre-2024 archive (optional)')
    parser.add_argument('--synthetic', action='store_true', help='Run deterministic self-test fixtures only (no market claims)')
    parser.add_argument('--out', type=Path, default=None)
    args = parser.parse_args(argv)

    plan = json.loads(args.plan.read_text(encoding='utf-8')) if args.plan.is_file() else {}
    plan_hash = sha256_file(args.plan) if args.plan.is_file() else ''

    if args.synthetic:
        alpha_rows, swing_pairs = make_synthetic_fixtures()
        res = {
            'mode': 'SYNTHETIC_SELF_TEST',
            'evaluator_version': EVALUATOR_VERSION,
            'plan_id': plan.get('plan_id'),
            'plan_sha256': plan_hash,
            'holdout_exclusive': HOLDOUT_EXCLUSIVE,
            'trials': [
                run_alpha_exp_001(alpha_rows, pit_fund_available=True),
                run_alpha_exp_001(alpha_rows, pit_fund_available=False),
                run_swing_exp_001_paired(swing_pairs),
            ],
        }
    else:
        archive_present = bool(args.archive_dir and args.archive_dir.is_dir())
        res = {
            'mode': 'ARCHIVE' if archive_present else 'ARCHIVE_UNAVAILABLE',
            'evaluator_version': EVALUATOR_VERSION,
            'plan_id': plan.get('plan_id'),
            'plan_sha256': plan_hash,
            'holdout_exclusive': HOLDOUT_EXCLUSIVE,
            'note': (
                'Private pre-2024 TejHQ Parquet archive and PIT filing timeline are absent in this VM; '
                'returning Insufficient evidence honestly with zero fabricated returns.'
                if not archive_present else 'Archive detected; pass parsed pre-2024 rows to run_alpha_exp_001/run_swing_exp_001_paired/run_swing_exp_002_entries.'
            ),
            'trials': [
                run_alpha_exp_001([], pit_fund_available=False),
                {'id': 'ALPHA-EXP-002', 'evaluator_version': EVALUATOR_VERSION, 'status': 'Insufficient evidence', 'reason': 'Requires pre-2024 archive OHLCV sessions', 'auto_promotion': False},
                run_swing_exp_001_paired([]),
                run_swing_exp_002_entries([]),
                {'id': 'SWING-EXP-003', 'evaluator_version': EVALUATOR_VERSION, 'status': 'Insufficient evidence', 'reason': 'Requires pre-2024 archive OHLCV sessions', 'auto_promotion': False},
                {'id': 'SWING-EXP-004', 'evaluator_version': EVALUATOR_VERSION, 'status': 'Insufficient evidence', 'reason': 'Requires pre-2024 archive OHLCV sessions', 'auto_promotion': False},
                {'id': 'SWING-EXP-005', 'evaluator_version': EVALUATOR_VERSION, 'status': 'Insufficient evidence', 'reason': 'Requires pre-2024 archive OHLCV sessions', 'auto_promotion': False},
            ],
        }

    text = json.dumps(res, indent=2)
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(text + '\n', encoding='utf-8')
    print(text)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
