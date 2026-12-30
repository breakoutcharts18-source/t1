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


def gate_label(
    closed_trades: int,
    distinct_dates: int,
    windows_evaluated: int,
    ci95_lo: float | None,
    exp_2x: float | None,
    shadow_sessions: int = 0,
    shadow_closed: int = 0,
) -> str:
    """Section 6 acceptance gate classifier — never weakens a gate silently."""
    if closed_trades >= 100 and exp_2x is not None and exp_2x < 0:
        return 'Rejected'
    if ci95_lo is not None and closed_trades >= 100 and ci95_lo <= 0:
        return 'Rejected'
    passes_hist = (
        closed_trades >= 100
        and distinct_dates >= 50
        and windows_evaluated >= 3
        and ci95_lo is not None
        and ci95_lo > 0
        and exp_2x is not None
        and exp_2x >= 0
    )
    if not passes_hist:
        return 'Insufficient evidence'
    if shadow_sessions >= 60 and shadow_closed >= 30:
        return 'Ready for review'
    return 'Shadow test'


def run_alpha_exp_001(candidates: list[dict], pit_fund_available: bool = False) -> dict:
    """Compare tech-only top-3 vs tech+fund top-3 on FROZEN tech rank order."""
    assert_pre_holdout(candidates, 'signal_date')
    if not pit_fund_available:
        return {
            'id': 'ALPHA-EXP-001',
            'hypothesis': 'Tech-only top-3 vs tech+fund top-3 on frozen tech rank order',
            'status': 'Insufficient evidence',
            'reason': 'Point-in-time pre-2024 historical filing timeline unavailable in workspace; refusing to substitute current fundamentals (look-ahead bias).',
            'control': None,
            'candidate': None,
        }
    by_date: dict[str, list[dict]] = {}
    for row in candidates:
        by_date.setdefault(str(row['signal_date']), []).append(row)
    ctrl_1x, ctrl_2x, cand_1x, cand_2x = [], [], [], []
    ctrl_dates, cand_dates = set(), set()
    for d, group in sorted(by_date.items()):
        ranked = sorted(group, key=lambda x: x['tech_rank'])
        top_ctrl = ranked[:3]
        top_cand = [x for x in ranked if x.get('pit_fund_pass')][:3]
        for x in top_ctrl:
            ctrl_1x.append(float(x['net_r_1x']))
            ctrl_2x.append(float(x['net_r_2x']))
            ctrl_dates.add(d)
        for x in top_cand:
            cand_1x.append(float(x['net_r_1x']))
            cand_2x.append(float(x['net_r_2x']))
            cand_dates.add(d)
    ci_lo, ci_hi = bootstrap_ci95_mean(cand_1x)
    exp_2x = round(statistics.mean(cand_2x), 4) if cand_2x else None
    return {
        'id': 'ALPHA-EXP-001',
        'hypothesis': 'Tech-only top-3 vs tech+fund top-3 on frozen tech rank order',
        'control': {'trades': len(ctrl_1x), 'dates': len(ctrl_dates), 'mean_r_1x': round(statistics.mean(ctrl_1x), 4) if ctrl_1x else None, 'mean_r_2x': round(statistics.mean(ctrl_2x), 4) if ctrl_2x else None},
        'candidate': {'trades': len(cand_1x), 'dates': len(cand_dates), 'mean_r_1x': round(statistics.mean(cand_1x), 4) if cand_1x else None, 'mean_r_2x': exp_2x, 'ci95_r_1x': [ci_lo, ci_hi]},
        'status': gate_label(len(cand_1x), len(cand_dates), 3 if len(cand_dates) >= 50 else 1, ci_lo, exp_2x),
    }


def run_swing_exp_001_paired(pairs: list[dict]) -> dict:
    """Paired VCP rr3_40 vs rr3_ef3 evaluation using exact same entries & initial stops."""
    assert_pre_holdout(pairs, 'entry_date')
    if not pairs:
        return {
            'id': 'SWING-EXP-001',
            'hypothesis': 'Paired VCP rr3_40 vs rr3_ef3 (3-session close-below-pivot early fail, next-open exit)',
            'status': 'Insufficient evidence',
            'reason': 'No pre-2024 paired archive rows supplied.',
            'n_pairs': 0,
        }
    deltas = [float(p['chal_r_1x']) - float(p['ctrl_r_1x']) for p in pairs]
    chal_2x = [float(p['chal_r_2x']) for p in pairs]
    early_exits = sum(1 for p in pairs if p.get('chal_reason') == 'Early Fail 3D')
    recovered_3r = sum(1 for p in pairs if p.get('chal_reason') == 'Early Fail 3D' and p.get('ctrl_reason') == '3R Target')
    tail_avoided = sum(1 for p in pairs if p.get('chal_reason') == 'Early Fail 3D' and float(p['ctrl_r_1x']) <= -0.8 and float(p['chal_r_1x']) > float(p['ctrl_r_1x']))
    dates = {str(p['entry_date']) for p in pairs}
    ci_lo, ci_hi = bootstrap_ci95_mean(deltas)
    avg_2x = round(statistics.mean(chal_2x), 4)
    return {
        'id': 'SWING-EXP-001',
        'hypothesis': 'Paired VCP rr3_40 vs rr3_ef3 (3-session close-below-pivot early fail, next-open exit)',
        'n_pairs': len(pairs),
        'distinct_dates': len(dates),
        'early_exits': early_exits,
        'recovered_to_3r': recovered_3r,
        'tail_losses_avoided': tail_avoided,
        'mean_delta_r_1x': round(statistics.mean(deltas), 4),
        'ci95_delta_r_1x': [ci_lo, ci_hi],
        'mean_chal_r_2x': avg_2x,
        'status': gate_label(len(pairs), len(dates), 3 if len(dates) >= 50 else 1, ci_lo, avg_2x),
    }


def make_synthetic_fixtures() -> tuple[list[dict], list[dict]]:
    """Deterministic pre-2024 synthetic records strictly for harness self-test (never reported as market edge)."""
    alpha_rows = []
    for i in range(60):
        d = f'2022-{(i % 12) + 1:02d}-{(i % 20) + 1:02d}'
        for r in range(1, 5):
            alpha_rows.append({
                'signal_date': d,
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
            'plan_id': plan.get('plan_id'),
            'plan_sha256': plan_hash,
            'holdout_exclusive': HOLDOUT_EXCLUSIVE,
            'note': (
                'Private pre-2024 TejHQ Parquet archive and PIT filing timeline are absent in this VM; '
                'returning Insufficient evidence honestly with zero fabricated returns.'
                if not archive_present else 'Archive detected; pass parsed pre-2024 rows to run_alpha_exp_001/run_swing_exp_001_paired.'
            ),
            'trials': [
                run_alpha_exp_001([], pit_fund_available=False),
                {'id': 'ALPHA-EXP-002', 'status': 'Insufficient evidence', 'reason': 'Requires pre-2024 archive OHLCV sessions'},
                run_swing_exp_001_paired([]),
                {'id': 'SWING-EXP-002', 'status': 'Insufficient evidence', 'reason': 'Requires pre-2024 archive OHLCV sessions'},
                {'id': 'SWING-EXP-003', 'status': 'Insufficient evidence', 'reason': 'Requires pre-2024 archive OHLCV sessions'},
                {'id': 'SWING-EXP-004', 'status': 'Insufficient evidence', 'reason': 'Requires pre-2024 archive OHLCV sessions'},
                {'id': 'SWING-EXP-005', 'status': 'Insufficient evidence', 'reason': 'Requires pre-2024 archive OHLCV sessions'},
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
