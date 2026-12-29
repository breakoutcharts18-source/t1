"""Historical Trade DNA / Analogue Outcome Index (STRICTLY PRE-2024; 2024+ SEALED).

Builds license-safe empirical outcome distributions from the private TejHQ archive
keyed by (setup, regime, rs_tier, deliv_tier) with fallbacks (setup, regime) and (setup,).
Zero tickers, zero raw prices, zero 2024+ observations are ever emitted.
"""
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import statistics

from archive import atomic
from archive_ext import attach_delivery_view
from quality import connect, require
from research_lab import HOLDOUT_CUTOFF, build_feature_table


def _pct(vals: list[float], th: float) -> float | None:
    if not vals:
        return None
    return round(100.0 * sum(1 for v in vals if v >= th) / len(vals), 1)


def _quant(vals: list[float], q: float) -> float | None:
    if not vals:
        return None
    s = sorted(vals)
    idx = min(len(s) - 1, max(0, int(round(q * (len(s) - 1)))))
    return round(s[idx] * 100.0, 2)


def _summarize_bucket(rows: list[dict]) -> dict:
    n = len(rows)
    r20 = [x['ret20'] for x in rows if x['ret20'] is not None]
    r60 = [x['ret60'] for x in rows if x['ret60'] is not None]
    r120 = [x['ret120'] for x in rows if x['ret120'] is not None]
    mfe20 = [x['mfe20'] for x in rows if x['mfe20'] is not None]
    mfe60 = [x['mfe60'] for x in rows if x['mfe60'] is not None]
    mfe120 = [x['mfe120'] for x in rows if x['mfe120'] is not None]
    mfe252 = [x['mfe252'] for x in rows if x['mfe252'] is not None]
    mae60 = [x['mae60'] for x in rows if x['mae60'] is not None]
    fails = [x['fail5'] for x in rows if x['fail5'] is not None]
    d20 = [x['days_to_20'] for x in rows if x['days_to_20'] is not None]
    return {
        'n': n,
        'fail_5d_n': len(fails),
        'fail_5d_pct': round(100.0 * sum(fails) / len(fails), 1) if len(fails) >= 15 else None,
        'hit_10_20d': _pct(mfe20, 0.10),
        'hit_20_60d': _pct(mfe60, 0.20),
        'hit_30_60d': _pct(mfe60, 0.30),
        'hit_50_120d': _pct(mfe120, 0.50),
        'hit_100_252d': _pct(mfe252, 1.00),
        'med_ret_20d': _quant(r20, 0.50),
        'med_ret_60d': _quant(r60, 0.50),
        'p25_ret_60d': _quant(r60, 0.25),
        'p75_ret_60d': _quant(r60, 0.75),
        'med_ret_120d': _quant(r120, 0.50),
        'med_mfe_60d': _quant(mfe60, 0.50),
        'med_mae_60d': _quant(mae60, 0.50),
        'med_days_to_20pct': int(round(statistics.median(d20))) if d20 else None,
        'note': 'Empirical forward close/high touch rates (not guaranteed capturable P&L)',
    }


def build_analogues_index(root: Path, out_path: Path) -> dict:
    require(HOLDOUT_CUTOFF == '2024-01-01', '2024+ holdout must remain sealed')
    accepted = json.loads((root / 'accepted.json').read_text())
    manifest = accepted['manifest']

    with connect(root, manifest) as con:
        has_delivery = attach_delivery_view(con, root)
        build_feature_table(con, has_delivery)

        # Sample non-overlapping 5-session-spaced liquid-500 observations (strictly clean bars, < 2024-01-01)
        # Forward windows reject any stock experiencing |1d r| > 40% or > 14d calendar gap in next 60 bars.
        rows = con.execute("""
            WITH flagged AS (
              SELECT
                f.*,
                r.regime,
                CASE
                  WHEN f.prev_cl > 0 AND abs(f.cl / f.prev_cl - 1.0) > 0.40 THEN 1
                  WHEN f.prev_t IS NOT NULL AND (f.t - f.prev_t) > 10 THEN 1
                  ELSE 0
                END AS anom_bar,
                max(CASE
                  WHEN f.prev_cl > 0 AND abs(f.cl / f.prev_cl - 1.0) > 0.40 THEN 1
                  WHEN f.prev_t IS NOT NULL AND (f.t - f.prev_t) > 10 THEN 1
                  ELSE 0
                END) OVER (PARTITION BY f.isin ORDER BY f.t ROWS BETWEEN 1 FOLLOWING AND 60 FOLLOWING) AS fwd_anom60,
                max(CASE
                  WHEN f.prev_cl > 0 AND abs(f.cl / f.prev_cl - 1.0) > 0.40 THEN 1
                  WHEN f.prev_t IS NOT NULL AND (f.t - f.prev_t) > 10 THEN 1
                  ELSE 0
                END) OVER (PARTITION BY f.isin ORDER BY f.t ROWS BETWEEN 1 FOLLOWING AND 120 FOLLOWING) AS fwd_anom120,
                max(CASE
                  WHEN f.prev_cl > 0 AND abs(f.cl / f.prev_cl - 1.0) > 0.40 THEN 1
                  WHEN f.prev_t IS NOT NULL AND (f.t - f.prev_t) > 10 THEN 1
                  ELSE 0
                END) OVER (PARTITION BY f.isin ORDER BY f.t ROWS BETWEEN 1 FOLLOWING AND 252 FOLLOWING) AS fwd_anom252,
                lead(f.cl, 20) OVER w / NULLIF(f.cl, 0) - 1 AS ret20,
                lead(f.cl, 60) OVER w / NULLIF(f.cl, 0) - 1 AS ret60,
                lead(f.cl, 120) OVER w / NULLIF(f.cl, 0) - 1 AS ret120,
                max(f.h) OVER (w ROWS BETWEEN 1 FOLLOWING AND 20 FOLLOWING) / NULLIF(f.cl, 0) - 1 AS mfe20,
                max(f.h) OVER (w ROWS BETWEEN 1 FOLLOWING AND 60 FOLLOWING) / NULLIF(f.cl, 0) - 1 AS mfe60,
                max(f.h) OVER (w ROWS BETWEEN 1 FOLLOWING AND 120 FOLLOWING) / NULLIF(f.cl, 0) - 1 AS mfe120,
                max(f.h) OVER (w ROWS BETWEEN 1 FOLLOWING AND 252 FOLLOWING) / NULLIF(f.cl, 0) - 1 AS mfe252,
                min(f.l) OVER (w ROWS BETWEEN 1 FOLLOWING AND 60 FOLLOWING) / NULLIF(f.cl, 0) - 1 AS mae60,
                CASE WHEN least(
                  lead(f.cl, 1) OVER w, lead(f.cl, 2) OVER w, lead(f.cl, 3) OVER w,
                  lead(f.cl, 4) OVER w, lead(f.cl, 5) OVER w
                ) < f.piv20 THEN 1 ELSE 0 END AS fail5,
                count(*) OVER (w ROWS BETWEEN 1 FOLLOWING AND 60 FOLLOWING) AS fc60,
                count(*) OVER (w ROWS BETWEEN 1 FOLLOWING AND 120 FOLLOWING) AS fc120,
                count(*) OVER (w ROWS BETWEEN 1 FOLLOWING AND 252 FOLLOWING) AS fc252,
                CASE
                  WHEN max(f.h) OVER (w ROWS BETWEEN 1 FOLLOWING AND 10 FOLLOWING) >= f.cl * 1.20 THEN 10
                  WHEN max(f.h) OVER (w ROWS BETWEEN 1 FOLLOWING AND 20 FOLLOWING) >= f.cl * 1.20 THEN 20
                  WHEN max(f.h) OVER (w ROWS BETWEEN 1 FOLLOWING AND 40 FOLLOWING) >= f.cl * 1.20 THEN 40
                  WHEN max(f.h) OVER (w ROWS BETWEEN 1 FOLLOWING AND 60 FOLLOWING) >= f.cl * 1.20 THEN 60
                  ELSE NULL
                END AS days_to_20
              FROM feat f
              JOIN regimes r ON f.date = r.date
              WINDOW w AS (PARTITION BY f.isin ORDER BY f.t)
            )
            SELECT
              date::VARCHAR, regime, rs_pct, deliv20, deliv60,
              cl, sma50, sma200, sma200_prev20, hi252, piv20, p_cl, prev_piv20,
              rng10, rng10_a, rng10_b, avol5, avol50_prior, vol, avol20_prev,
              ret63, ret21, ret5, p_h, p_l, h, l, low20_prev, elap252, sma20,
              ret20, ret60, ret120, mfe20, mfe60, mfe120, mfe252, mae60, fail5,
              fc60, fc120, fc252, days_to_20, fwd_anom120, fwd_anom252
            FROM flagged
            WHERE in_liq500 = 1 AND elap63 = 63 AND atr14 > 0
              AND date >= DATE '2013-01-01' AND date < DATE '2023-10-01'
              AND anom_bar = 0 AND coalesce(fwd_anom60, 0) = 0
              AND fc60 >= 60 AND (t % 5 = 0)
        """).fetchall()

    # Classify each observation into matching setup labels + RS/delivery tiers
    buckets_4 = {}  # (setup, regime, rs_tier, deliv_tier)
    buckets_2 = {}  # (setup, regime)
    buckets_1 = {}  # (setup,)
    base_all = []
    base_by_reg = {}

    for r in rows:
        (dt, reg, rs, del20, del60, cl, sma50, sma200, sma200_p, hi252, piv20, pcl, ppiv20,
         rng10, rngA, rngB, av5, av50p, vol, av20p, ret63, ret21, ret5, ph, pl, h, l, lo20p, e252, sma20,
         ret20, ret60, ret120, mfe20, mfe60, mfe120, mfe252, mae60, fail5,
         fc60, fc120, fc252, days_to_20, fwd_anom120, fwd_anom252) = r

        rec = {
            'ret20': float(ret20) if ret20 is not None else None,
            'ret60': float(ret60) if ret60 is not None else None,
            'ret120': float(ret120) if (ret120 is not None and fc120 >= 120 and not fwd_anom120) else None,
            'mfe20': float(mfe20) if mfe20 is not None else None,
            'mfe60': float(mfe60) if mfe60 is not None else None,
            'mfe120': float(mfe120) if (mfe120 is not None and fc120 >= 120 and not fwd_anom120) else None,
            'mfe252': float(mfe252) if (mfe252 is not None and fc252 >= 252 and not fwd_anom252) else None,
            'mae60': float(mae60) if mae60 is not None else None,
            'fail5': int(fail5) if (piv20 and pcl and cl >= piv20 and pcl < ppiv20 and fail5 is not None) else None,
            'days_to_20': int(days_to_20) if days_to_20 is not None else None,
        }
        base_all.append(rec)
        base_by_reg.setdefault(reg, []).append(rec)

        if rs is None or sma50 is None or sma50 <= 0:
            continue
        rs_f = float(rs)
        rs_tier = 'RS85+' if rs_f >= 0.85 else ('RS65-85' if rs_f >= 0.65 else 'RS<65')
        del_delta = (float(del20) - float(del60)) if (del20 is not None and del60 is not None) else 0.0
        del_tier = 'DEL_ACC' if (del20 is not None and float(del20) >= 45.0 and del_delta >= 5.0) else 'DEL_STD'

        trend = cl > sma50 and sma200 and sma50 > sma200
        rising200 = sma200_p and sma200 > sma200_p
        dry = av50p and av50p > 0 and (av5 / av50p) <= 0.70
        rvol = (vol / av20p) if (av20p and av20p > 0) else 0.0

        setups = []
        if e252 == 252 and trend and hi252 and cl >= hi252 * 0.98 and pcl and pcl < hi252 * 0.98 and rvol >= 1.2:
            setups.append('52WH_BREAKOUT')
        if trend and rising200 and hi252 and cl >= hi252 * 0.85 and rngA and rngB and rng10 and rngA > rngB > rng10 and rng10 <= 0.08 and dry:
            setups.append('VCP')
        if trend and ret63 and ret63 > 0.10 and rng10 and rng10 <= 0.06 and piv20 and cl >= piv20 * 0.94:
            setups.append('TIGHT10')
        if trend and piv20 and ppiv20 and l <= piv20 * 1.015 and cl >= piv20 and pcl and pcl > ppiv20 and ret5 is not None and ret5 < 0.06:
            setups.append('RETEST')
        if trend and ph and pl and h <= ph and l >= pl and rng10 and rng10 <= 0.08:
            setups.append('INSIDE_BAR')
        if e252 == 252 and hi252 and cl >= hi252 * 0.93 and rs_f >= 0.85 and ret21 and ret21 > 0:
            setups.append('EARLY_LEADER')
        if trend and sma20 and l <= sma20 * 1.01 and cl >= sma20 and ret63 and ret63 > 0.12 and rvol <= 1.2:
            setups.append('PULLBACK20')
        if has_delivery and trend and del20 is not None and del60 is not None and del20 >= 45.0 and (del20 - del60) >= 8.0 and hi252 and cl >= hi252 * 0.90:
            setups.append('DELIV_ACCUM')
        if lo20p and l < lo20p and cl > lo20p and rvol >= 1.2 and sma200 and cl > sma200:
            setups.append('FAILED_BD_REVERSAL')

        for st in setups:
            buckets_1.setdefault(st, []).append(rec)
            buckets_2.setdefault(f'{st}|{reg}', []).append(rec)
            buckets_4.setdefault(f'{st}|{reg}|{rs_tier}|{del_tier}', []).append(rec)

    payload = {
        'schema': 1,
        'generated_at_utc': datetime.now(timezone.utc).isoformat(),
        'source_revision': manifest['revision'],
        'holdout_cutoff_exclusive': HOLDOUT_CUTOFF,
        'holdout_status': 'SEALED — 2024+ excluded',
        'sample_window': '2013-01-01 to 2023-09-30 (clean, 5-session spaced, |1d r|<=40%, gap<=10 sessions)',
        'total_clean_observations': len(base_all),
        'base_rate_all': _summarize_bucket(base_all),
        'base_rate_by_regime': {k: _summarize_bucket(v) for k, v in sorted(base_by_reg.items())},
        'by_setup': {k: _summarize_bucket(v) for k, v in sorted(buckets_1.items()) if len(v) >= 25},
        'by_setup_regime': {k: _summarize_bucket(v) for k, v in sorted(buckets_2.items()) if len(v) >= 25},
        'by_dna_tier': {k: _summarize_bucket(v) for k, v in sorted(buckets_4.items()) if len(v) >= 30},
        'caveat': 'Aggregate anonymized historical touch/return frequencies from pre-2024 archive. Zero individual tickers or raw prices. Not a live forecast.',
    }
    out_path.parent.mkdir(parents=True, exist_ok=True)
    atomic(out_path, payload)
    return payload


if __name__ == '__main__':
    root = Path.home() / '.local/share/t1-alpha'
    out = Path(__file__).resolve().parent / 'reports' / 'analogues_index.json'
    idx = build_analogues_index(root, out)
    print(f"Analogues index saved -> {out} | obs={idx['total_clean_observations']} | setups={len(idx['by_setup'])} | tiers={len(idx['by_dna_tier'])}")
