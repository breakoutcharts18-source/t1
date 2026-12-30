#!/usr/bin/env python3
"""Deterministic acceptance tests for Tasks 04 & 07 (alpha/experiments/run_experiments.py)."""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import run_experiments as RE  # noqa: E402


def test_task04_zero_delta_cannot_pass() -> None:
    rows = []
    for i in range(50):
        d = f'2022-{(i % 12) + 1:02d}-{(i % 20) + 1:02d}'
        for r in range(1, 4):
            rows.append({
                'signal_date': d,
                'exit_date': d,
                'symbol': f'S{r}',
                'tech_rank': r,
                'pit_fund_pass': True,
                'net_r_1x': 0.30,
                'net_r_2x': 0.20,
            })
    res = RE.run_alpha_exp_001(rows, pit_fund_available=True)
    assert res['incremental_delta']['mean_daily_delta_pct'] == 0.0, f'Expected 0 delta, got {res}'
    assert res['status'] == 'Rejected', f'Zero incremental gain must never advance, got {res["status"]}'
    assert res['auto_promotion'] is False


def test_task04_single_period_and_gate_failures() -> None:
    # 50 dates in ONE window cannot count as 3 windows
    g_one = RE.evaluate_acceptance_gates(
        closed_trades=150, distinct_dates=50, windows_evaluated=1, windows_positive=1,
        mean_delta=0.1, ci_lo=0.05, exp_2x=0.1, max_dd_pct=10.0,
    )
    assert g_one['label'] == 'Insufficient evidence'
    # Drawdown breach -> Rejected
    g_dd = RE.evaluate_acceptance_gates(
        closed_trades=150, distinct_dates=60, windows_evaluated=3, windows_positive=3,
        mean_delta=0.2, ci_lo=0.1, exp_2x=0.1, max_dd_pct=31.0,
    )
    assert g_dd['label'] == 'Rejected'
    # Negative 2x costs -> Rejected
    g_2x = RE.evaluate_acceptance_gates(
        closed_trades=150, distinct_dates=60, windows_evaluated=3, windows_positive=3,
        mean_delta=0.2, ci_lo=0.1, exp_2x=-0.05, max_dd_pct=10.0,
    )
    assert g_2x['label'] == 'Rejected'
    # Insufficient forward shadow -> Shadow test (never Ready for review)
    g_sh = RE.evaluate_acceptance_gates(
        closed_trades=150, distinct_dates=60, windows_evaluated=3, windows_positive=2,
        mean_delta=0.2, ci_lo=0.1, exp_2x=0.05, max_dd_pct=10.0, shadow_sessions=20, shadow_closed=10,
    )
    assert g_sh['label'] == 'Shadow test' and g_sh['auto_promotion'] is False


def test_task04_purged_boundary_and_holdout_seal() -> None:
    rows = [{'signal_date': f'2022-01-{i:02d}', 'exit_date': f'2022-02-{(i % 20) + 1:02d}'} for i in range(1, 31)]
    wins = RE._partition_walk_forward(rows, 'signal_date', 3, 'exit_date')
    assert len(wins) == 3
    assert sum(w['purged'] for w in wins) > 0, 'Trades crossing window cutoff must be purged'

    try:
        RE.run_alpha_exp_001([{'signal_date': '2024-01-02', 'symbol': 'SEAL', 'tech_rank': 1, 'pit_fund_pass': True, 'net_r_1x': 0.5, 'net_r_2x': 0.4}], pit_fund_available=True)
        raise AssertionError('2024+ holdout row must raise ValueError')
    except ValueError:
        pass


def test_task07_swing_exp_002_reconciliation() -> None:
    cohorts = [
        # Gap beyond 3% chase limit
        {'symbol': 'GAP', 'signal_date': '2022-03-01', 'pivot': 100.0, 'stop': 94.0, 'signal_close': 101.0, 'signal_rvol': 1.8,
         'future_bars': [{'date': '2022-03-02', 'open': 105.0, 'high': 108.0, 'low': 104.0, 'close': 107.0}] * 6},
        # Runner with no retest (opens inside 3% chase, then rallies without pulling back to <= 101.5)
        {'symbol': 'RUN', 'signal_date': '2022-03-01', 'pivot': 100.0, 'stop': 94.0, 'signal_close': 101.0, 'signal_rvol': 1.8,
         'future_bars': [{'date': f'2022-03-0{j}', 'open': 102.0 if j == 2 else 108.0, 'high': 125.0, 'low': 102.0 if j == 2 else 107.0, 'close': 110.0} for j in range(2, 8)]},
        # Ambiguous stop/target bar
        {'symbol': 'AMB', 'signal_date': '2022-03-01', 'pivot': 100.0, 'stop': 94.0, 'signal_close': 101.0, 'signal_rvol': 1.6,
         'future_bars': [
             {'date': '2022-03-02', 'open': 100.5, 'high': 125.0, 'low': 93.0, 'close': 110.0},
             {'date': '2022-03-03', 'open': 101.0, 'high': 104.0, 'low': 100.0, 'close': 103.0},
             {'date': '2022-03-04', 'open': 102.0, 'high': 106.0, 'low': 101.0, 'close': 105.0},
             {'date': '2022-03-07', 'open': 103.0, 'high': 107.0, 'low': 102.0, 'close': 106.0},
             {'date': '2022-03-08', 'open': 104.0, 'high': 108.0, 'low': 103.0, 'close': 107.0},
         ]},
    ]
    res = RE.run_swing_exp_002_entries(cohorts)
    assert res['auto_promotion'] is False
    assert res['arms']['next_open']['rejected'] == 1
    assert res['arms']['next_open']['ambiguous_bars'] == 1
    assert res['arms']['retest_5d']['expired'] >= 1
    for name, arm in res['arms'].items():
        assert arm['filled'] + arm['rejected'] + arm['expired'] + arm['pending'] == len(cohorts), f'Unreconciled arm {name}'


if __name__ == '__main__':
    test_task04_zero_delta_cannot_pass()
    test_task04_single_period_and_gate_failures()
    test_task04_purged_boundary_and_holdout_seal()
    test_task07_swing_exp_002_reconciliation()
    print('alpha/experiments/test_experiments.py: OK')
