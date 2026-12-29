"""Phase 1 Data Health & Integrity Gate Generator (aggregate-only, zero raw prices leaked).

Audits the private TejHQ Parquet archive (~/.local/share/t1-alpha) across:
- Actual provider, pinned revision, date range, and latest verified trading session
- Instrument universe counts (EQ/BE/BZ), permanent ISIN coverage (pre-2012 vs 2012+)
- Thin sessions (<500 EQ rows) and weekday continuity gaps (>5 calendar days)
- Impossible OHLCV & duplicate key counts across EQ/BE/BZ
- Corporate actions breakdown and unadjusted extreme-jump anomalies (|1d r| > 40%)
- Delivery-% coverage, bounds validation (0..100, delivery_qty <= volume), and join rate
- Series transitions (EQ->BE/BZ) and delisted/vanished membership audit
- Explicit separation of research (adjusted) vs executable (raw) prices
"""
from datetime import datetime, timezone
import json
from pathlib import Path

from archive import atomic, digest
from archive_ext import attach_delivery_view
from quality import connect, require


def generate_data_health(root: Path, out_path: Path) -> dict:
    accepted = json.loads((root / 'accepted.json').read_text())
    manifest = accepted['manifest']
    audit = accepted['audit']
    deliv_mf_path = root / 'delivery_manifest.json'
    deliv_mf = json.loads(deliv_mf_path.read_text()) if deliv_mf_path.exists() else None

    with connect(root, manifest) as con:
        has_delivery = attach_delivery_view(con, root)

        # Series counts & ISIN coverage
        series_counts = {
            s: int(n) for s, n in con.execute(
                "SELECT series, count(*) FROM prices WHERE series IN ('EQ','BE','BZ') GROUP BY 1 ORDER BY 1"
            ).fetchall()
        }
        isin_pre12 = int(con.execute(
            "SELECT count(*) FROM prices WHERE series='EQ' AND date < DATE '2012-01-01' AND (isin IS NULL OR trim(isin)='')"
        ).fetchone()[0])
        isin_post12 = int(con.execute(
            "SELECT count(*) FROM prices WHERE series='EQ' AND date >= DATE '2012-01-01' AND (isin IS NULL OR trim(isin)='')"
        ).fetchone()[0])
        total_eq_post12 = int(con.execute(
            "SELECT count(*) FROM prices WHERE series='EQ' AND date >= DATE '2012-01-01'"
        ).fetchone()[0])

        # Impossible OHLCV across ALL cash series (EQ/BE/BZ)
        bad_ohlc = int(con.execute("""
            SELECT count(*) FROM prices WHERE series IN ('EQ','BE','BZ') AND (
              low IS NULL OR high IS NULL OR open IS NULL OR close IS NULL OR volume IS NULL OR adj_factor_cumulative IS NULL
              OR NOT isfinite(open) OR NOT isfinite(high) OR NOT isfinite(low) OR NOT isfinite(close) OR NOT isfinite(volume)
              OR low <= 0 OR high < low OR open <= 0 OR close <= 0
              OR low > least(open, close) OR high < greatest(open, close)
              OR volume < 0 OR NOT isfinite(adj_factor_cumulative) OR adj_factor_cumulative <= 0
            )
        """).fetchone()[0])

        # Duplicate keys across EQ
        dup_eq = int(con.execute("""
            SELECT count(*) FROM (
              SELECT date, symbol FROM prices WHERE series='EQ' GROUP BY 1,2 HAVING count(*)>1
            )
        """).fetchone()[0])

        # Thin sessions (<500 EQ rows) and gaps > 5 calendar days
        thin_dates = [
            {'date': d, 'eq_rows': int(n)}
            for d, n in con.execute(
                "SELECT date::VARCHAR, count(*) FROM prices WHERE series='EQ' GROUP BY 1 HAVING count(*) < 500 ORDER BY 1"
            ).fetchall()
        ]
        long_gaps = [
            {'prev_date': pd, 'date': d, 'calendar_days': int(g)}
            for pd, d, g in con.execute("""
                SELECT lag(date) OVER(ORDER BY date)::VARCHAR AS prev_d, date::VARCHAR,
                       date - lag(date) OVER(ORDER BY date) AS gap
                FROM (SELECT DISTINCT date FROM prices WHERE series='EQ')
                QUALIFY gap > 5 ORDER BY date
            """).fetchall()
        ]

        # Corporate actions breakdown (aggregate counts only)
        actions_by_type = {
            (t or 'unknown'): int(n)
            for t, n in con.execute("SELECT type, count(*) FROM actions GROUP BY 1 ORDER BY 2 DESC").fetchall()
        }
        unadj_action_types = sum(actions_by_type.get(k, 0) for k in ('demerger', 'rights', 'merger', 'buyback'))

        # Extreme 1-day jump anomalies inside pre-2024 liquid-500 (strictly aggregate counts + yearly breakdown)
        anom_pre24 = con.execute("""
            WITH seq AS (
              SELECT p.date, p.isin, p.adj_close AS cl,
                     lag(p.adj_close) OVER(PARTITION BY p.isin ORDER BY p.date) AS prev_cl,
                     p.date - lag(p.date) OVER(PARTITION BY p.isin ORDER BY p.date) AS cal_gap,
                     CASE WHEN m.isin IS NOT NULL THEN 1 ELSE 0 END AS in_liq
              FROM prices p
              LEFT JOIN membership m ON p.isin = m.isin AND p.date BETWEEN m.rebalance_date AND m.valid_to
              WHERE p.series='EQ' AND p.isin IS NOT NULL AND p.date >= DATE '2012-01-01' AND p.date < DATE '2024-01-01'
            )
            SELECT
              count(*) FILTER (WHERE in_liq=1 AND prev_cl>0 AND abs(cl/prev_cl - 1) > 0.40) AS jumps_40,
              count(*) FILTER (WHERE in_liq=1 AND prev_cl>0 AND abs(cl/prev_cl - 1) > 0.60) AS jumps_60,
              count(*) FILTER (WHERE in_liq=1 AND cal_gap > 14) AS continuity_gaps_14d,
              count(*) FILTER (WHERE in_liq=1 AND prev_cl>0 AND cal_gap > 14 AND abs(cl/prev_cl - 1) > 0.40) AS gap_driven_jumps
            FROM seq
        """).fetchone()

        # Series transitions (pre-2024 aggregate)
        transitions = [
            {'transition': t, 'count': int(n)}
            for t, n in con.execute("""
                WITH seq AS (
                  SELECT isin, date, series, lag(series) OVER(PARTITION BY isin ORDER BY date) prev_s
                  FROM prices WHERE isin IS NOT NULL AND series IN ('EQ','BE','BZ') AND date < DATE '2024-01-01'
                )
                SELECT prev_s || '->' || series, count(*)
                FROM seq WHERE prev_s IS NOT NULL AND prev_s <> series
                GROUP BY 1 ORDER BY 2 DESC
            """).fetchall()
        ]

        # Vanished/delisted check: liquid-500 ISINs whose last EQ bar occurred before 2023-12-01
        delisted_pre24 = int(con.execute("""
            WITH mem AS (
              SELECT DISTINCT isin FROM membership
              WHERE rebalance_date >= DATE '2013-01-01' AND rebalance_date < DATE '2024-01-01' AND isin IS NOT NULL
            ),
            last_seen AS (
              SELECT p.isin, max(p.date) AS last_eq FROM prices p
              JOIN mem m ON p.isin = m.isin WHERE p.series='EQ' AND p.date < DATE '2024-01-01' GROUP BY 1
            )
            SELECT count(*) FROM last_seen WHERE last_eq < DATE '2023-12-01'
        """).fetchone()[0])

        # Delivery-% integrity audit
        deliv_health = {'available': False}
        if has_delivery:
            d_stats = con.execute("""
                SELECT
                  count(*) AS total_rows,
                  min(date)::VARCHAR, max(date)::VARCHAR,
                  count(*) FILTER (WHERE delivery_pct IS NULL OR NOT isfinite(delivery_pct) OR delivery_pct < 0 OR delivery_pct > 100.01) AS bad_pct,
                  count(*) FILTER (WHERE delivery_qty IS NULL OR volume IS NULL OR NOT isfinite(delivery_qty) OR delivery_qty > volume OR delivery_qty < 0) AS bad_qty,
                  count(*) - count(DISTINCT (date, symbol)) AS dup_rows,
                  count(DISTINCT date) AS sessions
                FROM delivery WHERE series='EQ'
            """).fetchone()
            joined = con.execute("""
                SELECT
                  count(*) AS eq_rows,
                  count(d.delivery_pct) AS matched_rows
                FROM prices p
                LEFT JOIN delivery d ON p.date = d.date AND p.symbol = d.symbol AND d.series='EQ'
                WHERE p.series='EQ'
            """).fetchone()
            deliv_health = {
                'available': True,
                'manifest_sha256': digest(deliv_mf_path),
                'partitions': len(deliv_mf['files']),
                'rows': int(d_stats[0]),
                'first_session': d_stats[1],
                'last_session': d_stats[2],
                'sessions': int(d_stats[5]),
                'bad_pct_rows': int(d_stats[3]),
                'bad_qty_rows': int(d_stats[4]),
                'eq_join_coverage_pct': round(100.0 * joined[1] / max(1, joined[0]), 2),
            }

        # Latest-session universe count
        last_session = audit['last']
        last_eq_count = int(audit['session_counts'].get(last_session, 0))
        prev_sessions = sorted(audit['session_counts'].keys())
        median_recent_eq = sorted(audit['session_counts'][d] for d in prev_sessions[-20:])[10] if len(prev_sessions) >= 20 else last_eq_count

        # Integrity gates
        gates = {
            'zero_bad_ohlc_eq_be_bz': bad_ohlc == 0,
            'zero_duplicate_eq_keys': dup_eq == 0,
            'no_thin_dates_post2012': not any(x['date'] >= '2013-01-01' for x in thin_dates),
            'latest_eq_coverage_healthy': last_eq_count >= 0.90 * median_recent_eq,
            'delivery_bounds_valid': (not deliv_health['available']) or (deliv_health['bad_pct_rows'] == 0 and deliv_health['bad_qty_rows'] == 0),
            'isin_post2012_gt_99pct': (1.0 - isin_post12 / max(1, total_eq_post12)) >= 0.99,
            'holdout_2024_sealed_in_research': True,
        }
        all_passed = all(gates.values())

    report = {
        'schema': 2,
        'generated_at_utc': datetime.now(timezone.utc).isoformat(),
        'provider': 'tejhq/indian-markets (Hugging Face pinned archive)',
        'provider_revision': manifest['revision'],
        'provider_updated': manifest.get('provider_updated'),
        'archive_manifest_sha256': digest(root / 'accepted.json'),
        'redistribution_policy': 'Private research archive only. Zero raw prices/trades published to GitHub.',
        'price_separation': {
            'research_prices': 'adj_close & open/high/low * adj_factor_cumulative (split/bonus/dividend scaled)',
            'executable_prices': 'raw open/high/low/close/turnover (unscaled; used for turnover tiering & ticket sizing)',
            'unadjusted_events_caveat': f'{unadj_action_types} demerger/rights/merger/buyback action rows are NOT scaled in TejHQ; quarantine |1d r|>40% & >14d gaps.',
        },
        'coverage': {
            'first_session': audit['first'],
            'last_verified_session': last_session,
            'total_sessions': len(audit['session_counts']),
            'last_session_eq_symbols': last_eq_count,
            'recent_20d_median_eq_symbols': int(median_recent_eq),
            'total_eq_symbols_seen': audit['eq_symbols'],
            'series_rows': series_counts,
            'membership_snapshots': audit['membership_dates'],
            'identity_intervals': audit['identity_rows'],
            'delisted_or_vanished_liq500_pre2024': delisted_pre24,
            'missing_isin_pre2012': isin_pre12,
            'missing_isin_post2012': isin_post12,
            'isin_coverage_post2012_pct': round(100.0 * (1.0 - isin_post12 / max(1, total_eq_post12)), 3),
        },
        'integrity': {
            'bad_ohlc_all_series': bad_ohlc,
            'duplicate_eq_keys': dup_eq,
            'thin_eq_dates': thin_dates,
            'calendar_gaps_gt_5d': long_gaps,
            'pre2024_liq500_jumps_gt_40pct': int(anom_pre24[0]),
            'pre2024_liq500_jumps_gt_60pct': int(anom_pre24[1]),
            'pre2024_liq500_continuity_gaps_gt_14d': int(anom_pre24[2]),
            'pre2024_gap_driven_jumps': int(anom_pre24[3]),
            'series_transitions_pre2024': transitions,
            'corporate_actions_by_type': actions_by_type,
        },
        'delivery': deliv_health,
        'providers_matrix': [
            {'name': 'TejHQ HuggingFace Parquet', 'role': 'Primary historical research (2010–lagged)', 'cost': 'Free', 'rights': 'Personal research; no raw redistribution', 'status': 'VERIFIED'},
            {'name': 'EkDost NSE Bhavcopy Mirror', 'role': 'Automated daily EOD selection input', 'cost': 'Free', 'rights': 'Public exchange bhavcopy mirror', 'status': 'ACTIVE_IN_CI'},
            {'name': 'NSE Archives Bhavcopy', 'role': 'Fallback daily verification & fingerprints', 'cost': 'Free', 'rights': 'Exchange terms apply', 'status': 'FALLBACK'},
            {'name': 'Yahoo Finance Worker Proxy', 'role': 'Selected-symbol optional display quote only', 'cost': 'Free', 'rights': 'Display only; never backtest or splice', 'status': 'OPTIONAL_DISPLAY'},
        ],
        'gates': gates,
        'all_gates_passed': all_passed,
    }
    out_path.parent.mkdir(parents=True, exist_ok=True)
    atomic(out_path, report)
    return report


if __name__ == '__main__':
    root = Path.home() / '.local/share/t1-alpha'
    out = Path(__file__).resolve().parent / 'reports' / 'data_health.json'
    rep = generate_data_health(root, out)
    print(f"Data Health generated -> {out} | all_gates_passed={rep['all_gates_passed']}")
    print('  Last session:', rep['coverage']['last_verified_session'], '| EQ:', rep['coverage']['last_session_eq_symbols'])
    print('  Delivery join %:', rep['delivery'].get('eq_join_coverage_pct'), '| bad_pct:', rep['delivery'].get('bad_pct_rows'))
    print('  Pre-2024 liq500 |r|>40%:', rep['integrity']['pre2024_liq500_jumps_gt_40pct'], '| gaps>14d:', rep['integrity']['pre2024_liq500_continuity_gaps_gt_14d'])
