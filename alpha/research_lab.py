"""Project ALPHA — Empirical Discovery & Validation Lab (STRICTLY PRE-2024; 2024+ SEALED).

Runs on private TejHQ Parquet cache (~/.local/share/t1-alpha) outside the public repo.
Writes ONLY aggregate, license-safe research summaries (never raw prices or trade rows).
"""
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import random
import statistics

from archive import atomic, digest
from archive_ext import attach_delivery_view, reconcile_series_and_thin_dates
from costs import CostModel
from portfolio_sim import simulate_portfolio
from quality import connect, require
from stats_validation import bh_fdr, block_bootstrap_ci, deflated_sharpe_ratio, two_sided_mean_pvalue

HOLDOUT_CUTOFF = '2024-01-01'
DISCOVERY_START = '2013-01-01'
VALIDATION_START = '2020-01-01'


def build_feature_table(con, has_delivery: bool):
    """Build strictly causal daily feature table for NSE liquid-500 universe (< 2024-01-01)."""
    require(HOLDOUT_CUTOFF == '2024-01-01', 'Holdout locked')
    deliv_join = (
        """LEFT JOIN delivery dl ON p.date = dl.date AND p.symbol = dl.symbol AND dl.series = 'EQ'"""
        if has_delivery
        else ""
    )
    deliv_cols = (
        "dl.delivery_pct AS deliv_pct, dl.delivery_qty AS deliv_qty,"
        if has_delivery
        else "NULL::DOUBLE AS deliv_pct, NULL::DOUBLE AS deliv_qty,"
    )

    con.execute("""
        CREATE OR REPLACE TEMP TABLE cal AS
        SELECT date, row_number() OVER (ORDER BY date) AS t
        FROM (
          SELECT date FROM prices
          WHERE series = 'EQ' AND date >= DATE '2012-01-01' AND date < DATE '2024-01-01'
          GROUP BY date HAVING count(*) >= 500
        )
    """)

    # Keep only rows that belong to any monthly liquid-500 snapshot (+ 260d warmup)
    con.execute(f"""
        CREATE OR REPLACE TEMP TABLE universe_syms AS
        SELECT DISTINCT isin FROM membership
        WHERE rebalance_date >= DATE '2012-01-01' AND rebalance_date < DATE '2024-01-01'
          AND isin IS NOT NULL AND starts_with(isin, 'INE')
    """)

    con.execute(f"""
        CREATE OR REPLACE TEMP TABLE base_eq AS
        SELECT
          c.t, p.date, p.symbol, p.isin, p.series,
          p.open * p.adj_factor_cumulative AS o,
          p.high * p.adj_factor_cumulative AS h,
          p.low  * p.adj_factor_cumulative AS l,
          p.adj_close AS cl,
          p.close AS raw_c,
          p.volume AS vol,
          p.turnover AS turn,
          p.adj_factor_cumulative AS af,
          {deliv_cols}
          CASE WHEN p.series = 'EQ' AND m.isin IS NOT NULL THEN 1 ELSE 0 END AS in_liq500,
          m.rank AS liq_rank
        FROM prices p
        JOIN cal c ON p.date = c.date
        JOIN universe_syms u ON p.isin = u.isin
        LEFT JOIN membership m
          ON p.isin = m.isin AND p.date BETWEEN m.rebalance_date AND m.valid_to
        {deliv_join}
        WHERE p.series IN ('EQ', 'BE', 'BZ') AND p.date < DATE '2024-01-01'
          AND p.high >= p.low AND p.low > 0 AND p.volume > 0 AND p.adj_close > 0
          AND p.open > 0 AND p.high >= greatest(p.open, p.close) * 0.999 AND p.low <= least(p.open, p.close) * 1.001
        QUALIFY row_number() OVER (
          PARTITION BY p.date, p.isin
          ORDER BY CASE p.series WHEN 'EQ' THEN 1 WHEN 'BE' THEN 2 ELSE 3 END
        ) = 1
    """)

    # Rolling strictly-causal indicators per ISIN (no future bars referenced)
    con.execute("""
        CREATE OR REPLACE TEMP TABLE feat AS
        WITH step1 AS (
          SELECT *,
            lag(cl, 1) OVER w AS prev_cl,
            lag(t, 1) OVER w AS prev_t,
            avg(cl) OVER (w ROWS BETWEEN 19 PRECEDING AND CURRENT ROW) AS sma20,
            avg(cl) OVER (w ROWS BETWEEN 49 PRECEDING AND CURRENT ROW) AS sma50,
            CASE WHEN count(*) OVER (w ROWS BETWEEN 199 PRECEDING AND CURRENT ROW) = 200 THEN avg(cl) OVER (w ROWS BETWEEN 199 PRECEDING AND CURRENT ROW) ELSE NULL END AS sma200,
            avg(turn) OVER (w ROWS BETWEEN 19 PRECEDING AND CURRENT ROW) AS aturn20,
            avg(vol) OVER (w ROWS BETWEEN 20 PRECEDING AND 1 PRECEDING) AS avol20_prev,
            avg(vol) OVER (w ROWS BETWEEN 4 PRECEDING AND CURRENT ROW) AS avol5,
            avg(vol) OVER (w ROWS BETWEEN 54 PRECEDING AND 5 PRECEDING) AS avol50_prior,
            avg(deliv_pct) OVER (w ROWS BETWEEN 19 PRECEDING AND CURRENT ROW) AS deliv20,
            avg(deliv_pct) OVER (w ROWS BETWEEN 59 PRECEDING AND CURRENT ROW) AS deliv60,
            max(h) OVER (w ROWS BETWEEN 251 PRECEDING AND CURRENT ROW) AS hi252,
            max(h) OVER (w ROWS BETWEEN 20 PRECEDING AND 1 PRECEDING) AS piv20,
            min(l) OVER (w ROWS BETWEEN 20 PRECEDING AND 1 PRECEDING) AS low20_prev,
            max(h) OVER (w ROWS BETWEEN 9 PRECEDING AND CURRENT ROW) /
              NULLIF(min(l) OVER (w ROWS BETWEEN 9 PRECEDING AND CURRENT ROW), 0) - 1 AS rng10,
            max(h) OVER (w ROWS BETWEEN 19 PRECEDING AND 10 PRECEDING) /
              NULLIF(min(l) OVER (w ROWS BETWEEN 19 PRECEDING AND 10 PRECEDING), 0) - 1 AS rng10_b,
            max(h) OVER (w ROWS BETWEEN 29 PRECEDING AND 20 PRECEDING) /
              NULLIF(min(l) OVER (w ROWS BETWEEN 29 PRECEDING AND 20 PRECEDING), 0) - 1 AS rng10_a,
            max(h) OVER (w ROWS BETWEEN 19 PRECEDING AND CURRENT ROW) /
              NULLIF(min(l) OVER (w ROWS BETWEEN 19 PRECEDING AND CURRENT ROW), 0) - 1 AS rng20,
            cl / NULLIF(lag(cl, 5) OVER w, 0) - 1 AS ret5,
            cl / NULLIF(lag(cl, 21) OVER w, 0) - 1 AS ret21,
            cl / NULLIF(lag(cl, 63) OVER w, 0) - 1 AS ret63,
            cl / NULLIF(lag(cl, 126) OVER w, 0) - 1 AS ret126,
            cl / NULLIF(lag(cl, 252) OVER w, 0) - 1 AS ret252,
            t - lag(t, 63) OVER w AS elap63,
            t - lag(t, 126) OVER w AS elap126,
            t - lag(t, 252) OVER w AS elap252,
            max(h) OVER (w ROWS BETWEEN 1 PRECEDING AND 1 PRECEDING) AS prev_h,
            min(l) OVER (w ROWS BETWEEN 1 PRECEDING AND 1 PRECEDING) AS prev_l
          FROM base_eq
          WINDOW w AS (PARTITION BY isin ORDER BY t)
        ),
        step2 AS (
          SELECT *,
            greatest(h - l, abs(h - coalesce(prev_cl, cl)), abs(l - coalesce(prev_cl, cl))) AS tr,
            CASE WHEN in_liq500 = 1 AND elap63 = 63 THEN 1 ELSE 0 END AS rs_elig
          FROM step1
        ),
        step3 AS (
          SELECT *,
            avg(tr) OVER (PARTITION BY isin ORDER BY t ROWS BETWEEN 13 PRECEDING AND CURRENT ROW) AS atr14,
            avg(tr) OVER (PARTITION BY isin ORDER BY t ROWS BETWEEN 59 PRECEDING AND CURRENT ROW) AS atr60,
            CASE WHEN count(*) OVER (PARTITION BY isin ORDER BY t ROWS BETWEEN 219 PRECEDING AND CURRENT ROW) = 220 THEN lag(sma200, 20) OVER (PARTITION BY isin ORDER BY t) ELSE NULL END AS sma200_prev20,
            lag(cl, 1) OVER (PARTITION BY isin ORDER BY t) AS p_cl,
            lag(piv20, 1) OVER (PARTITION BY isin ORDER BY t) AS prev_piv20,
            lag(low20_prev, 1) OVER (PARTITION BY isin ORDER BY t) AS prev_low20,
            lag(sma20, 1) OVER (PARTITION BY isin ORDER BY t) AS prev_sma20,
            lag(h, 1) OVER (PARTITION BY isin ORDER BY t) AS p_h,
            lag(l, 1) OVER (PARTITION BY isin ORDER BY t) AS p_l
          FROM step2
        ),
        rs_ranks AS (
          SELECT date, isin,
            percent_rank() OVER (
              PARTITION BY date
              ORDER BY (0.5*coalesce(ret63,0) + 0.3*coalesce(ret126,0) + 0.2*coalesce(ret252,0))
            ) AS rs_pct
          FROM step3
          WHERE rs_elig = 1
        )
        SELECT s.*, r.rs_pct
        FROM step3 s
        LEFT JOIN rs_ranks r ON s.date = r.date AND s.isin = r.isin
    """)
    rs_mean, rs_max = con.execute(
        "SELECT avg(rs_pct), max(rs_pct) FROM feat WHERE in_liq500=1 AND elap63=63 AND date >= DATE '2013-01-01'"
    ).fetchone()
    require(0.45 <= float(rs_mean) <= 0.55 and float(rs_max) >= 0.99, f'RS percentile sanity failed: mean={rs_mean}, max={rs_max}')

    # Causal daily market breadth across active liquid-500 stocks
    con.execute("""
        CREATE OR REPLACE TEMP TABLE breadth AS
        SELECT
          date,
          count(*) AS n_liq,
          avg(CASE WHEN cl > sma20 THEN 1.0 ELSE 0.0 END) AS pct_abv20,
          avg(CASE WHEN cl > sma50 THEN 1.0 ELSE 0.0 END) AS pct_abv50,
          avg(CASE WHEN cl > sma200 THEN 1.0 ELSE 0.0 END) AS pct_abv200,
          avg(CASE WHEN cl >= hi252 * 0.98 THEN 1.0 ELSE 0.0 END) AS pct_near_hi,
          avg(CASE WHEN cl <= hi252 * 0.70 THEN 1.0 ELSE 0.0 END) AS pct_dd30,
          median(ret21) AS med_ret21,
          median(ret5) AS med_ret5
        FROM feat
        WHERE in_liq500 = 1 AND date >= DATE '2013-01-01' AND date < DATE '2024-01-01'
          AND elap63 = 63
        GROUP BY date ORDER BY date
    """)

    # Assign causal regime labels (zero future data!)
    con.execute("""
        CREATE OR REPLACE TEMP TABLE regimes AS
        WITH r1 AS (
          SELECT *,
            pct_abv20 - lag(pct_abv20, 5) OVER (ORDER BY date) AS chg_abv20_5d,
            lag(pct_abv50, 10) OVER (ORDER BY date) AS abv50_10d_ago
          FROM breadth
        )
        SELECT date, n_liq, pct_abv20, pct_abv50, pct_abv200, pct_near_hi, pct_dd30, med_ret21, med_ret5,
          CASE
            WHEN pct_abv50 >= 0.55 AND pct_abv20 >= 0.50 THEN 'Strong'
            WHEN pct_abv50 < 0.40 AND abv50_10d_ago < 0.35 AND chg_abv20_5d >= 0.12 THEN 'EarlyRecovery'
            WHEN pct_abv50 < 0.40 AND pct_abv20 < 0.45 THEN 'Weak'
            ELSE 'Mixed'
          END AS regime
        FROM r1
    """)


def run_winner_study(con, has_delivery: bool) -> dict:
    """Reverse-engineer +10/+20/+30/+50/+100/+200% moves vs matched failures at t-5..t-60."""
    # Sample first trading day of each month in 2013-2023 (clean, low-overlap cross-sections)
    # Forward outcomes strictly bounded before 2024-01-01!
    rows = con.execute("""
        WITH m_dates AS (
          SELECT DISTINCT rebalance_date AS d FROM membership
          WHERE rebalance_date >= DATE '2013-01-01' AND rebalance_date < DATE '2023-07-01'
        ),
        fwd AS (
          SELECT
            f.date, f.isin, f.t, f.cl, f.rs_pct, f.rng10, f.rng20,
            f.atr14 / NULLIF(f.atr60, 0) AS atr_ratio,
            f.avol5 / NULLIF(f.avol50_prior, 0) AS vol_dry,
            f.deliv20, f.deliv20 - f.deliv60 AS deliv_delta,
            f.cl / NULLIF(f.hi252, 0) - 1 AS off_hi252,
            f.ret21, f.ret63, f.liq_rank,
            CASE WHEN f.cl > f.sma50 AND f.sma50 > f.sma200 THEN 1.0 ELSE 0.0 END AS trend_aligned,
            r.pct_abv50 AS breadth50,
            CASE
              WHEN f.prev_cl > 0 AND abs(f.cl / f.prev_cl - 1.0) > 0.40 THEN 1
              WHEN f.prev_t IS NOT NULL AND (f.t - f.prev_t) > 10 THEN 1
              ELSE 0
            END AS anom_bar,
            f.in_liq500, f.elap63, f.atr14,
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
            -- Forward close-to-max-high over 20, 60, 120 sessions (only inside pre-2024!)
            max(f.h) OVER (PARTITION BY f.isin ORDER BY f.t ROWS BETWEEN 1 FOLLOWING AND 20 FOLLOWING) / NULLIF(f.cl, 0) - 1 AS fwd_hi20,
            max(f.h) OVER (PARTITION BY f.isin ORDER BY f.t ROWS BETWEEN 1 FOLLOWING AND 60 FOLLOWING) / NULLIF(f.cl, 0) - 1 AS fwd_hi60,
            max(f.h) OVER (PARTITION BY f.isin ORDER BY f.t ROWS BETWEEN 1 FOLLOWING AND 120 FOLLOWING) / NULLIF(f.cl, 0) - 1 AS fwd_hi120,
            lead(f.cl, 60) OVER (PARTITION BY f.isin ORDER BY f.t) / NULLIF(f.cl, 0) - 1 AS fwd_cl60,
            count(*) OVER (PARTITION BY f.isin ORDER BY f.t ROWS BETWEEN 1 FOLLOWING AND 120 FOLLOWING) AS fwd_cnt
          FROM feat f
          JOIN regimes r ON f.date = r.date
        )
        SELECT date::VARCHAR, liq_rank, rs_pct, rng10, rng20, atr_ratio, vol_dry,
               deliv20, deliv_delta, off_hi252, ret21, ret63, trend_aligned, breadth50,
               fwd_hi20, fwd_hi60, CASE WHEN fwd_cnt >= 120 AND coalesce(fwd_anom120, 0) = 0 THEN fwd_hi120 ELSE NULL END, fwd_cl60
        FROM fwd
        JOIN m_dates md ON fwd.date = md.d
        WHERE fwd.in_liq500 = 1 AND fwd.elap63 = 63 AND fwd.atr14 > 0
          AND fwd_cnt >= 60 AND fwd_hi60 IS NOT NULL
          AND anom_bar = 0 AND coalesce(fwd_anom60, 0) = 0
    """).fetchall()

    cols = ['date', 'liq_rank', 'rs_pct', 'rng10', 'rng20', 'atr_ratio', 'vol_dry',
            'deliv20', 'deliv_delta', 'off_hi252', 'ret21', 'ret63', 'trend_aligned', 'breadth50',
            'fwd_hi20', 'fwd_hi60', 'fwd_hi120', 'fwd_cl60']
    data = [dict(zip(cols, r)) for r in rows]

    # Distribution of exceptional moves across horizons
    thresholds = [0.10, 0.20, 0.30, 0.50, 1.00, 2.00]
    counts_by_horizon = {}
    for h_col, label in [('fwd_hi20', '20d'), ('fwd_hi60', '60d'), ('fwd_hi120', '120d')]:
        valid = [d[h_col] for d in data if d[h_col] is not None and math.isfinite(d[h_col])]
        counts_by_horizon[label] = {
            f'+{int(th*100)}%': {
                'count': sum(1 for v in valid if v >= th),
                'pct': round(100.0 * sum(1 for v in valid if v >= th) / max(1, len(valid)), 2),
            }
            for th in thresholds
        }

    # Compare 60d +30% winners vs matched non-winners (same date, liquid tier bucket)
    winners = [d for d in data if d['fwd_hi60'] is not None and d['fwd_hi60'] >= 0.30]
    non_winners = [d for d in data if d['fwd_hi60'] is not None and d['fwd_hi60'] < 0.15]

    features_to_test = [
        'rs_pct', 'rng10', 'rng20', 'atr_ratio', 'vol_dry',
        'off_hi252', 'ret21', 'ret63', 'trend_aligned', 'breadth50',
    ] + (['deliv20', 'deliv_delta'] if has_delivery else [])

    # Split discovery (2013-2019, 90d embargo for 60d forward windows) vs validation (2020-2023)
    disc_w = [d for d in winners if d['date'] < '2019-10-01']
    disc_n = [d for d in non_winners if d['date'] < '2019-10-01']
    val_w = [d for d in winners if d['date'] >= VALIDATION_START]
    val_n = [d for d in non_winners if d['date'] >= VALIDATION_START]

    def cohens_d(a, b):
        if len(a) < 20 or len(b) < 20:
            return None
        ma, mb = statistics.mean(a), statistics.mean(b)
        va, vb = statistics.variance(a), statistics.variance(b)
        sp = math.sqrt(((len(a) - 1) * va + (len(b) - 1) * vb) / (len(a) + len(b) - 2))
        return (ma - mb) / sp if sp > 1e-12 else 0.0

    def p_diff(a, b):
        if len(a) < 20 or len(b) < 20:
            return 1.0
        ma, mb = statistics.mean(a), statistics.mean(b)
        se = math.sqrt(statistics.variance(a) / len(a) + statistics.variance(b) / len(b))
        if se <= 1e-12:
            return 1.0
        z = abs(ma - mb) / se
        return max(0.0, min(1.0, math.erfc(z / math.sqrt(2.0))))

    feat_results = []
    pvals = []
    for fk in features_to_test:
        dw = [float(x[fk]) for x in disc_w if x[fk] is not None and math.isfinite(float(x[fk]))]
        dn = [float(x[fk]) for x in disc_n if x[fk] is not None and math.isfinite(float(x[fk]))]
        vw = [float(x[fk]) for x in val_w if x[fk] is not None and math.isfinite(float(x[fk]))]
        vn = [float(x[fk]) for x in val_n if x[fk] is not None and math.isfinite(float(x[fk]))]
        p = p_diff(dw, dn)
        pvals.append(p)
        d_disc = cohens_d(dw, dn)
        d_val = cohens_d(vw, vn)
        feat_results.append({
            'feature': fk,
            'disc_winner_mean': round(statistics.mean(dw), 4) if dw else None,
            'disc_loser_mean': round(statistics.mean(dn), 4) if dn else None,
            'disc_cohens_d': round(d_disc, 3) if d_disc is not None else None,
            'val_cohens_d': round(d_val, 3) if d_val is not None else None,
            'same_sign': (d_disc is not None and d_val is not None and d_disc * d_val > 0),
            'raw_p_disc': p,
        })
    qs = bh_fdr(pvals)
    for row, q in zip(feat_results, qs):
        row['bh_q_disc'] = round(q, 5)
        row['raw_p_disc'] = round(row['raw_p_disc'], 5)
    feat_results.sort(key=lambda r: abs(r['disc_cohens_d'] or 0), reverse=True)

    return {
        'observations': len(data),
        'winners_60d_30pct': len(winners),
        'non_winners_60d_lt15pct': len(non_winners),
        'move_frequency': counts_by_horizon,
        'pre_move_features': feat_results,
    }


def load_simulation_arrays(con):
    """Load compact pre-2024 liquid-500 OHLCV + indicator cache for fast portfolio simulation."""
    rows = con.execute("""
        SELECT
          date::VARCHAR, isin, o, h, l, cl, vol, af, raw_c,
          coalesce(atr14, 0), coalesce(sma20, 0), coalesce(aturn20, 1e8),
          in_liq500, coalesce(liq_rank, 999),
          coalesce(ret5, -9), coalesce(ret21, -9), coalesce(ret63, -9), coalesce(ret126, -9),
          coalesce(rs_pct, 0), coalesce(rng10, 9), coalesce(rng10_a, 9), coalesce(rng10_b, 9),
          coalesce(avol5, 0), coalesce(avol50_prior, 0), coalesce(avol20_prev, 0),
          coalesce(deliv20, -1), coalesce(deliv60, -1),
          coalesce(sma50, 0), coalesce(sma200, 0), coalesce(sma200_prev20, 0),
          coalesce(hi252, 0), coalesce(piv20, 0), coalesce(prev_piv20, 0),
          coalesce(prev_cl, 0), coalesce(p_h, 0), coalesce(p_l, 0),
          coalesce(low20_prev, 0), coalesce(prev_low20, 0), coalesce(prev_sma20, 0),
          elap63, elap126, elap252,
          coalesce(t, 0), coalesce(prev_t, 0)
        FROM feat
        WHERE date >= DATE '2013-01-01' AND date < DATE '2024-01-01'
        ORDER BY date, isin
    """).fetchall()

    bars_by_date = {}
    meta_by_date = {}
    for r in rows:
        d, isin = r[0], r[1]
        bars_by_date.setdefault(d, {})[isin] = (r[2], r[3], r[4], r[5], r[6], r[7], r[8], r[9], r[10], r[11])
        if r[12] == 1:
            meta_by_date.setdefault(d, []).append(r)

    reg_rows = con.execute("SELECT date::VARCHAR, regime, pct_abv50 FROM regimes ORDER BY date").fetchall()
    regimes = {d: rg for d, rg, _ in reg_rows}
    dates = sorted(bars_by_date.keys())
    return dates, bars_by_date, meta_by_date, regimes


def build_signals(dates, meta_by_date, regimes, has_delivery: bool):
    """Build 12 genuinely distinct, strictly causal strategy signal maps."""
    strategies = {
        'BASE-EW500': {'max_pos': 20, 'max_wt': 0.05, 'exit': 'time', 'hold': 21, 'stop': 'none', 'monthly': True},
        'BASE-MOM63': {'max_pos': 10, 'max_wt': 0.10, 'exit': 'time', 'hold': 21, 'stop': 'none', 'monthly': True},
        'BASE-MOM126': {'max_pos': 10, 'max_wt': 0.10, 'exit': 'time', 'hold': 63, 'stop': 'none', 'monthly': True},
        'ALPHA-52WH': {'max_pos': 10, 'max_wt': 0.10, 'exit': 'sma20', 'hold': 60, 'stop': 'fixed_pct'},
        'ALPHA-VCP': {'max_pos': 10, 'max_wt': 0.10, 'exit': 'sma20', 'hold': 60, 'stop': 'fixed_pct'},
        'ALPHA-TIGHT10': {'max_pos': 10, 'max_wt': 0.10, 'exit': 'time', 'hold': 20, 'stop': 'fixed_pct'},
        'ALPHA-PULL20': {'max_pos': 10, 'max_wt': 0.10, 'exit': 'sma20', 'hold': 40, 'stop': 'fixed_pct'},
        'ALPHA-RETEST': {'max_pos': 10, 'max_wt': 0.10, 'exit': 'atr_trail', 'hold': 60, 'stop': 'atr'},
        'ALPHA-INSIDE': {'max_pos': 10, 'max_wt': 0.10, 'exit': 'time', 'hold': 15, 'stop': 'fixed_pct'},
        'ALPHA-EARLYLEAD': {'max_pos': 10, 'max_wt': 0.10, 'exit': 'atr_trail', 'hold': 60, 'stop': 'fixed_pct'},
        'ALPHA-FAILBD': {'max_pos': 10, 'max_wt': 0.10, 'exit': 'time', 'hold': 15, 'stop': 'fixed_pct'},
    }
    if has_delivery:
        strategies['ALPHA-DELIV'] = {'max_pos': 10, 'max_wt': 0.10, 'exit': 'atr_trail', 'hold': 60, 'stop': 'fixed_pct'}

    sigs = {k: {} for k in strategies}
    prev_month = ''
    for d in dates:
        ym = d[:7]
        is_month_start = ym != prev_month
        prev_month = ym
        rows = meta_by_date.get(d, [])
        if not rows:
            continue
        reg = regimes.get(d, 'Mixed')

        if is_month_start:
            # Equal-weight sample: top 20 deterministic stratified ranks (every 25th rank in liq500)
            ew = sorted([r for r in rows if r[39] == 63], key=lambda x: x[13])
            sigs['BASE-EW500'][d] = [{'symbol': r[1], 'sig_close': r[5], 'atr14': r[9]} for r in ew[::max(1, len(ew)//20)][:20]]
            m63 = sorted([r for r in rows if r[39] == 63 and r[16] > 0], key=lambda x: x[16], reverse=True)
            sigs['BASE-MOM63'][d] = [{'symbol': r[1], 'sig_close': r[5], 'atr14': r[9]} for r in m63[:15]]
            m126 = sorted([r for r in rows if r[40] == 126 and r[17] > 0], key=lambda x: x[17], reverse=True)
            sigs['BASE-MOM126'][d] = [{'symbol': r[1], 'sig_close': r[5], 'atr14': r[9]} for r in m126[:15]]

        # Daily swing setups ranked by causal RS percentile
        s52, svcp, stight, spull, sret, sins, searly, sfb, sdel = [], [], [], [], [], [], [], [], []
        for r in rows:
            isin, cl, h, l, vol, atr, sma20 = r[1], r[5], r[3], r[4], r[6], r[9], r[10]
            ret5, ret21, ret63, rs = r[14], r[15], r[16], r[18]
            rng10, rngA, rngB = r[19], r[20], r[21]
            av5, av50p, av20p = r[22], r[23], r[24]
            del20, del60 = r[25], r[26]
            sma50, sma200, sma200_p = r[27], r[28], r[29]
            hi252, piv20, ppiv20 = r[30], r[31], r[32]
            pcl, ph, pl, lo20p, _plo20, psma20 = r[33], r[34], r[35], r[36], r[37], r[38]
            e63, e252 = r[39], r[41]
            t_cur, t_prev = r[42], r[43]
            if e63 != 63 or sma50 <= 0 or atr <= 0 or h <= l:
                continue
            # Exclude fresh entries on unadjusted jump or multi-week gap bars
            if (pcl > 0 and abs(cl / pcl - 1.0) > 0.40) or (t_prev > 0 and (t_cur - t_prev) > 10):
                continue
            rvol = vol / av20p if av20p > 0 else 0
            trend = cl > sma50 and sma200 > 0 and sma50 > sma200
            rising200 = sma200_p > 0 and sma200 > sma200_p
            dry = av50p > 0 and (av5 / av50p) <= 0.70

            if e252 == 252 and trend and hi252 > 0 and cl >= hi252 * 0.98 and pcl < hi252 * 0.98 and rvol >= 1.2:
                s52.append((rs, isin, cl, atr))
            if trend and rising200 and hi252 > 0 and cl >= hi252 * 0.85 and rngA > rngB > rng10 and rng10 <= 0.08 and dry:
                svcp.append((rs, isin, cl, atr))
            if trend and ret63 > 0.10 and rng10 <= 0.06 and piv20 > 0 and cl >= piv20 * 0.94:
                stight.append((rs, isin, cl, atr))
            if trend and ret63 > 0.15 and l <= sma20 * 1.01 and cl >= sma20 and pcl > psma20 and rvol <= 1.2:
                spull.append((rs, isin, cl, atr))
            if trend and piv20 > 0 and ppiv20 > 0 and l <= piv20 * 1.015 and cl >= piv20 and pcl > ppiv20 and ret5 < 0.06:
                sret.append((rs, isin, cl, atr))
            if trend and ph > 0 and pl > 0 and h <= ph and l >= pl and rng10 <= 0.08:
                sins.append((rs, isin, cl, atr))
            if reg in ('Weak', 'Mixed', 'EarlyRecovery') and e252 == 252 and hi252 > 0 and cl >= hi252 * 0.93 and rs >= 0.85 and ret21 > 0:
                searly.append((rs, isin, cl, atr))
            if lo20p > 0 and l < lo20p and cl > lo20p and rvol >= 1.2 and cl > sma200:
                sfb.append((rs, isin, cl, atr))
            if has_delivery and trend and del20 >= 0 and del60 >= 0 and (del20 - del60) >= 8.0 and del20 >= 45.0 and hi252 > 0 and cl >= hi252 * 0.90:
                sdel.append((del20 - del60, isin, cl, atr))

        for name, bucket in [
            ('ALPHA-52WH', s52), ('ALPHA-VCP', svcp), ('ALPHA-TIGHT10', stight),
            ('ALPHA-PULL20', spull), ('ALPHA-RETEST', sret), ('ALPHA-INSIDE', sins),
            ('ALPHA-EARLYLEAD', searly), ('ALPHA-FAILBD', sfb),
        ]:
            if bucket:
                bucket.sort(key=lambda x: x[0], reverse=True)
                sigs[name][d] = [{'symbol': x[1], 'sig_close': x[2], 'atr14': x[3]} for x in bucket[:10]]
        if has_delivery and sdel:
            sdel.sort(key=lambda x: x[0], reverse=True)
            sigs['ALPHA-DELIV'][d] = [{'symbol': x[1], 'sig_close': x[2], 'atr14': x[3]} for x in sdel[:10]]

    return strategies, sigs


def run_false_breakout_study(con, has_delivery: bool) -> dict:
    """Purged time-split logistic regression predicting 5-session breakout failure (< 2024)."""
    del_col = "coalesce(deliv20 - deliv60, 0), coalesce(deliv20, 40)," if has_delivery else ""
    rows = con.execute(f"""
        WITH all_fwd AS (
          SELECT
            f.*,
            least(
              lead(f.cl, 1) OVER (PARTITION BY f.isin ORDER BY f.t),
              lead(f.cl, 2) OVER (PARTITION BY f.isin ORDER BY f.t),
              lead(f.cl, 3) OVER (PARTITION BY f.isin ORDER BY f.t),
              lead(f.cl, 4) OVER (PARTITION BY f.isin ORDER BY f.t),
              lead(f.cl, 5) OVER (PARTITION BY f.isin ORDER BY f.t)
            ) AS min_fwd5_cl,
            count(*) OVER (PARTITION BY f.isin ORDER BY f.t ROWS BETWEEN 1 FOLLOWING AND 5 FOLLOWING) AS fc
          FROM feat f
        )
        SELECT
          f.date::VARCHAR,
          ln(greatest(0.2, least(6.0, f.vol / NULLIF(f.avol20_prev, 0)))),
          least(5.0, greatest(0.0, (f.cl / f.piv20 - 1) * 100)),
          CASE WHEN f.h > f.l THEN (f.cl - f.l) / (f.h - f.l) ELSE 0.5 END,
          least(25.0, greatest(0.0, coalesce(f.rng10, 0.1) * 100)),
          least(60.0, greatest(-10.0, (f.cl / f.sma50 - 1) * 100)),
          r.pct_abv50 * 100,
          {del_col}
          CASE WHEN f.min_fwd5_cl < f.piv20 THEN 1 ELSE 0 END AS failed,
          f.fc
        FROM all_fwd f
        JOIN regimes r ON f.date = r.date
        WHERE f.in_liq500 = 1 AND f.elap63 = 63 AND f.piv20 > 0 AND f.prev_piv20 > 0
          AND f.cl >= f.piv20 AND f.cl <= f.piv20 * 1.05 AND f.p_cl < f.prev_piv20
          AND f.avol20_prev > 0 AND f.sma50 > 0
    """).fetchall()

    names = ['log_rvol', 'ext_pct', 'close_loc', 'rng10_pct', 'abv_sma50_pct', 'breadth50'] + (['deliv_delta', 'deliv20'] if has_delivery else [])
    data = [(r[0], [float(v) for v in r[1:-2]], int(r[-2])) for r in rows if r[-1] == 5 and all(v is not None and math.isfinite(float(v)) for v in r[1:-2])]
    # 7-day embargo before 2020-01-01
    train = [x for x in data if x[0] < '2019-12-20']
    test = [x for x in data if x[0] >= VALIDATION_START]
    if len(train) < 300 or len(test) < 100:
        return {'ok': False, 'reason': 'Insufficient breakout events'}

    k = len(names)
    mu = [sum(x[1][j] for x in train) / len(train) for j in range(k)]
    sd = [math.sqrt(sum((x[1][j] - mu[j]) ** 2 for x in train) / len(train)) or 1.0 for j in range(k)]
    def std(x): return [(x[j] - mu[j]) / sd[j] for j in range(k)]
    Z = [std(x[1]) for x in train]
    y = [x[2] for x in train]
    w = [0.0] * k
    base_p = sum(y) / len(y)
    b = math.log(max(0.01, min(0.99, base_p)) / max(0.01, min(0.99, 1 - base_p)))
    for _ in range(250):
        gw = [0.0] * k
        gb = 0.0
        for zi, yi in zip(Z, y):
            z = max(-30, min(30, b + sum(w[j] * zi[j] for j in range(k))))
            p = 1.0 / (1.0 + math.exp(-z))
            e = p - yi
            gb += e
            for j in range(k):
                gw[j] += e * zi[j]
        n = len(Z)
        b -= 0.4 * gb / n
        for j in range(k):
            w[j] -= 0.4 * (gw[j] / n + 0.02 * w[j])

    def pred(vec):
        zi = std(vec)
        z = max(-30, min(30, b + sum(w[j] * zi[j] for j in range(k))))
        return 1.0 / (1.0 + math.exp(-z))

    def auc(scores, labels):
        idx = sorted(range(len(scores)), key=lambda i: scores[i])
        ranks = [0.0] * len(scores)
        i = 0
        while i < len(idx):
            j = i
            while j + 1 < len(idx) and scores[idx[j + 1]] == scores[idx[i]]:
                j += 1
            for t in range(i, j + 1):
                ranks[idx[t]] = (i + j) / 2.0 + 1.0
            i = j + 1
        pos = sum(labels)
        neg = len(labels) - pos
        return (sum(ranks[i] for i in range(len(labels)) if labels[i]) - pos * (pos + 1) / 2.0) / (pos * neg) if pos and neg else 0.5

    ps = [pred(x[1]) for x in test]
    ys = [x[2] for x in test]
    rate = sum(ys) / len(ys)
    brier = sum((p - yi) ** 2 for p, yi in zip(ps, ys)) / len(ps)
    base_brier = rate * (1.0 - rate)
    model_auc = auc(ps, ys)
    ext_auc = auc([-x[1][1] for x in test], ys)
    return {
        'ok': True,
        'train_n': len(train),
        'test_n': len(test),
        'test_fail_rate_pct': round(rate * 100, 1),
        'test_auc': round(model_auc, 3),
        'ext_only_baseline_auc': round(ext_auc, 3),
        'auc_gain_vs_baseline': round(model_auc - ext_auc, 3),
        'test_brier': round(brier, 4),
        'base_brier': round(base_brier, 4),
        'beats_baseline': (model_auc - ext_auc >= 0.02 and brier < base_brier),
        'weights': {n: round(wj, 3) for n, wj in sorted(zip(names, w), key=lambda z: abs(z[1]), reverse=True)},
    }


def main():
    root = Path.home() / '.local/share/t1-alpha'
    accepted = json.loads((root / 'accepted.json').read_text())
    manifest = accepted['manifest']
    out_dir = Path(__file__).resolve().parent / 'reports'
    out_dir.mkdir(parents=True, exist_ok=True)

    print('Connecting private DuckDB archive...', flush=True)
    with connect(root, manifest) as con:
        has_delivery = attach_delivery_view(con, root)
        print('Delivery-% view attached:', has_delivery, flush=True)
        recon = reconcile_series_and_thin_dates(con)
        build_feature_table(con, has_delivery)

        print('Running winner reverse-engineering study (2013-2023)...', flush=True)
        winners = run_winner_study(con, has_delivery)

        print('Running false-breakout purged model study...', flush=True)
        false_break = run_false_breakout_study(con, has_delivery)

        print('Loading pre-2024 liquid-500 matrix for cash-ledger battery...', flush=True)
        dates, bars_by_date, meta_by_date, regimes = load_simulation_arrays(con)

    disc_dates = [d for d in dates if d < VALIDATION_START]
    val_dates = [d for d in dates if d >= VALIDATION_START]
    regime_counts = {}
    for d in dates:
        rg = regimes.get(d, 'Mixed')
        regime_counts[rg] = regime_counts.get(rg, 0) + 1

    print(f'Simulating 12 strategies x 2 splits x 2 cost levels ({len(dates)} sessions)...', flush=True)
    strategies, sigs = build_signals(dates, meta_by_date, regimes, has_delivery)
    cm1 = CostModel(multiplier=1.0)
    cm2 = CostModel(multiplier=2.0)
    n_trials = len(strategies)

    battery = []
    raw_vs_clean = []
    val_pvals = []
    for name, cfg in strategies.items():
        d_res = simulate_portfolio(disc_dates, bars_by_date, sigs[name], max_positions=cfg['max_pos'], max_pos_weight=cfg['max_wt'], exit_mode=cfg['exit'], max_hold=cfg['hold'], stop_mode=cfg['stop'], costs=cm1, anomaly_quarantine=True)
        v_res = simulate_portfolio(val_dates, bars_by_date, sigs[name], max_positions=cfg['max_pos'], max_pos_weight=cfg['max_wt'], exit_mode=cfg['exit'], max_hold=cfg['hold'], stop_mode=cfg['stop'], costs=cm1, anomaly_quarantine=True)
        v_raw = simulate_portfolio(val_dates, bars_by_date, sigs[name], max_positions=cfg['max_pos'], max_pos_weight=cfg['max_wt'], exit_mode=cfg['exit'], max_hold=cfg['hold'], stop_mode=cfg['stop'], costs=cm1, anomaly_quarantine=False)
        v_stress = simulate_portfolio(val_dates, bars_by_date, sigs[name], max_positions=cfg['max_pos'], max_pos_weight=cfg['max_wt'], exit_mode=cfg['exit'], max_hold=cfg['hold'], stop_mode=cfg['stop'], costs=cm2, anomaly_quarantine=True)
        pv = two_sided_mean_pvalue(v_res['daily_returns'], block=15)
        dsr = deflated_sharpe_ratio(v_res['daily_returns'], n_trials=n_trials)
        val_pvals.append(pv)
        battery.append({
            'id': name,
            'config': cfg,
            'discovery_2013_2019': d_res['summary'],
            'validation_2020_2023_1x': v_res['summary'],
            'validation_2020_2023_2x': v_stress['summary'],
            'val_p_raw': round(pv, 5),
            'val_dsr': round(dsr['dsr'], 3),
            'val_sr_star_ann': round(dsr['sr_star_ann'], 3),
        })
        raw_vs_clean.append({
            'id': name,
            'raw_cagr_pct': v_raw['summary']['cagr_pct'],
            'clean_cagr_pct': v_res['summary']['cagr_pct'],
            'raw_sharpe': v_raw['summary']['sharpe'],
            'clean_sharpe': v_res['summary']['sharpe'],
            'raw_kurt': v_raw['summary']['kurt'],
            'clean_kurt': v_res['summary']['kurt'],
            'raw_max_dd_pct': v_raw['summary']['max_dd_pct'],
            'clean_max_dd_pct': v_res['summary']['max_dd_pct'],
            'anomaly_exits_val': v_res['summary']['anomaly_exits'],
            'anomaly_exits_disc': d_res['summary']['anomaly_exits'],
        })

    qs = bh_fdr(val_pvals)
    for row, q in zip(battery, qs):
        row['val_bh_q'] = round(q, 5)
        d_cagr = row['discovery_2013_2019']['cagr_pct']
        v_cagr = row['validation_2020_2023_1x']['cagr_pct']
        v2_cagr = row['validation_2020_2023_2x']['cagr_pct']
        row['status'] = (
            'BENCHMARK' if row['id'].startswith('BASE-')
            else 'PROMISING' if (d_cagr > 0 and v_cagr > 0 and v2_cagr > 0 and q < 0.10 and row['val_dsr'] >= 0.50)
            else 'WEAK_OR_NOISE' if (d_cagr > 0 and v_cagr > 0)
            else 'REJECTED'
        )
    battery.sort(key=lambda r: r['validation_2020_2023_1x']['sharpe'], reverse=True)
    raw_vs_clean.sort(key=lambda r: abs(r['raw_kurt'] - r['clean_kurt']), reverse=True)

    # Exit & Stop architecture ablation on BASE-MOM63 + best non-benchmark strategy
    print('Running exit & stop architecture ablation...', flush=True)
    ablation = []
    for target_strat in ['BASE-MOM63', 'ALPHA-52WH']:
        for label, stop_m, exit_m, hold, tgt_r in [
            ('time10_nostop', 'none', 'time', 10, None),
            ('time20_nostop', 'none', 'time', 20, None),
            ('time60_nostop', 'none', 'time', 60, None),
            ('sma20_pct7', 'fixed_pct', 'sma20', 60, None),
            ('atr_trail_atrstop', 'atr', 'atr_trail', 120, None),
            ('target2R_pct7', 'fixed_pct', 'time', 60, 2.0),
        ]:
            v = simulate_portfolio(val_dates, bars_by_date, sigs[target_strat], max_positions=10, max_pos_weight=0.10, exit_mode=exit_m, max_hold=hold, stop_mode=stop_m, target_r=tgt_r, costs=cm1, anomaly_quarantine=True)
            ablation.append({'strategy': target_strat, 'variant': label, 'cagr_pct': v['summary']['cagr_pct'], 'max_dd_pct': v['summary']['max_dd_pct'], 'sharpe': v['summary']['sharpe'], 'calmar': v['summary']['calmar'], 'win_rate_pct': v['summary']['win_rate_pct'], 'avg_hold_days': v['summary']['avg_hold_days'], 'top5_share_pct': v['summary']['top5_gross_win_share_pct']})

    # Regime-gated cash exposure test on BASE-MOM63 and key swing strategies
    print('Running causal regime-gated exposure test...', flush=True)
    gated_exp = {}
    for i, d in enumerate(dates):
        prev_d = dates[i - 1] if i > 0 else d
        reg_prev = regimes.get(prev_d)
        gated_exp[d] = 1.0 if reg_prev in ('Strong', 'EarlyRecovery') else 0.5 if reg_prev == 'Mixed' else 0.0
    regime_tests = []
    for target_strat in ['BASE-MOM63', 'ALPHA-52WH', 'ALPHA-TIGHT10', 'ALPHA-DELIV']:
        if target_strat not in strategies:
            continue
        cfg = strategies[target_strat]
        ung_d = simulate_portfolio(disc_dates, bars_by_date, sigs[target_strat], max_positions=cfg['max_pos'], max_pos_weight=cfg['max_wt'], exit_mode=cfg['exit'], max_hold=cfg['hold'], stop_mode=cfg['stop'], costs=cm1, anomaly_quarantine=True)
        gat_d = simulate_portfolio(disc_dates, bars_by_date, sigs[target_strat], max_positions=cfg['max_pos'], max_pos_weight=cfg['max_wt'], exit_mode=cfg['exit'], max_hold=cfg['hold'], stop_mode=cfg['stop'], regime_exposure=gated_exp, costs=cm1, anomaly_quarantine=True)
        ung = simulate_portfolio(val_dates, bars_by_date, sigs[target_strat], max_positions=cfg['max_pos'], max_pos_weight=cfg['max_wt'], exit_mode=cfg['exit'], max_hold=cfg['hold'], stop_mode=cfg['stop'], costs=cm1, anomaly_quarantine=True)
        gat = simulate_portfolio(val_dates, bars_by_date, sigs[target_strat], max_positions=cfg['max_pos'], max_pos_weight=cfg['max_wt'], exit_mode=cfg['exit'], max_hold=cfg['hold'], stop_mode=cfg['stop'], regime_exposure=gated_exp, costs=cm1, anomaly_quarantine=True)
        regime_tests.append({
            'strategy': target_strat,
            'ungated_disc': {k: ung_d['summary'][k] for k in ('cagr_pct', 'max_dd_pct', 'sharpe', 'calmar', 'avg_utilization_pct')},
            'regime_gated_disc': {k: gat_d['summary'][k] for k in ('cagr_pct', 'max_dd_pct', 'sharpe', 'calmar', 'avg_utilization_pct')},
            'ungated_val': {k: ung['summary'][k] for k in ('cagr_pct', 'max_dd_pct', 'sharpe', 'calmar', 'avg_utilization_pct')},
            'regime_gated_val': {k: gat['summary'][k] for k in ('cagr_pct', 'max_dd_pct', 'sharpe', 'calmar', 'avg_utilization_pct')},
        })

    # Randomized-entry exposure-matched baseline (30 Monte Carlo draws on validation dates)
    rng = random.Random(2026)
    rand_cagrs, rand_sharpes = [], []
    for _ in range(30):
        rsig = {}
        prev_m = ''
        for d in val_dates:
            if d[:7] != prev_m:
                prev_m = d[:7]
                pool = meta_by_date.get(d, [])
                if pool:
                    picks = rng.sample(pool, min(10, len(pool)))
                    rsig[d] = [{'symbol': r[1], 'sig_close': r[5], 'atr14': r[9]} for r in picks]
        rr = simulate_portfolio(val_dates, bars_by_date, rsig, max_positions=10, max_pos_weight=0.10, exit_mode='time', max_hold=21, stop_mode='none', costs=cm1, anomaly_quarantine=True)
        rand_cagrs.append(rr['summary']['cagr_pct'])
        rand_sharpes.append(rr['summary']['sharpe'])

    report = {
        'schema': 2,
        'generated_at_utc': datetime.now(timezone.utc).isoformat(),
        'source_revision': manifest['revision'],
        'holdout_cutoff_exclusive': HOLDOUT_CUTOFF,
        'holdout_status': 'SEALED — zero outcome queries run on 2024-01-01 onward',
        'delivery_data_included': has_delivery,
        'anomaly_quarantine': {
            'enabled': True,
            'series_continuity': 'EQ+BE+BZ deduplicated for held marks/exits; EQ-only for fresh entries',
            'entry_guard': 'Exclude bars with |1d r| > 40% or > 10-session gap',
            'exit_guard': 'Quarantine |open/last_close - 1| > 45% or > 21-calendar-day jump at last_close',
        },
        'reconciliation': recon,
        'regime_session_counts_2013_2023': regime_counts,
        'random_baseline_val_30_runs': {
            'median_cagr_pct': round(statistics.median(rand_cagrs), 2),
            'p95_cagr_pct': round(sorted(rand_cagrs)[max(0, min(len(rand_cagrs) - 1, math.ceil(0.95 * len(rand_cagrs)) - 1))], 2),
            'median_sharpe': round(statistics.median(rand_sharpes), 3),
        },
        'strategy_battery': battery,
        'raw_vs_quarantined_val': raw_vs_clean,
        'exit_stop_ablation_val': ablation,
        'regime_gating_val': regime_tests,
        'winner_reverse_engineering': winners,
        'false_breakout_model': false_break,
        'disclaimer': 'Aggregate research only. No raw prices, tickers, trades, or investment advice. Liquidity-500 proxy != official Nifty 500 TRI. Zero PIT sectors or earnings.',
    }

    # Save aggregate report cleanly into repo reports/ AND append permanent registry entry privately
    atomic(out_dir / 'discovery_summary.json', report)
    with (root / 'registry.jsonl').open('a', encoding='utf-8') as f:
        f.write(json.dumps({
            'at': report['generated_at_utc'],
            'kind': 'ALPHA-LAB-BATTERY-v2-QUARANTINED',
            'revision': manifest['revision'],
            'holdout_sealed': HOLDOUT_CUTOFF,
            'delivery_included': has_delivery,
            'n_strategies': n_trials,
            'summary_sha256': digest(out_dir / 'discovery_summary.json'),
        }) + '\n')
    print('Saved aggregate report to', out_dir / 'discovery_summary.json', flush=True)


if __name__ == '__main__':
    main()
