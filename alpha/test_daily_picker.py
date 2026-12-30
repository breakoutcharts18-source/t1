"""Unit tests for Project ALPHA automated Daily Stock Discovery Engine."""
from datetime import date, timedelta
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from daily_picker import calc_risk_pct, classify_adaptive_regime, generate_daily_picks, wilson_ci_95

MONTH_ABBR = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']


def _bhav_name(d: date) -> str:
    return f'sec_bhavdata_full_{d.day:02d}{d.month:02d}{d.year:04d}.csv'


def _bhav_date(d: date) -> str:
    return f'{d.day:02d}-{MONTH_ABBR[d.month - 1]}-{d.year:04d}'


def _write_synthetic_market(market_dir: Path, *, weak_regime: bool = False, include_failed: bool = False, n_days: int = 260) -> list[date]:
    bhav = market_dir / 'bhav'
    meta = market_dir / 'meta'
    bhav.mkdir(parents=True, exist_ok=True)
    meta.mkdir(parents=True, exist_ok=True)
    (meta / 'corpactions.csv').write_text('SYMBOL,EX_DATE,SUBJECT\n')

    # Build weekday dates ending yesterday
    end_d = date.today() - timedelta(days=1)
    days = []
    cur = end_d
    while len(days) < n_days:
        if cur.weekday() < 5:
            days.append(cur)
        cur -= timedelta(days=1)
    days.reverse()

    # 505 EQ stocks (so >=500 coverage passes): base trend depends on weak_regime
    syms = [f'STK{i:03d}' for i in range(505)]
    if include_failed:
        syms.append('FAILHI')
    syms.append('GOODVCP')

    header = 'SYMBOL,SERIES,DATE1,PREV_CLOSE,OPEN_PRICE,HIGH_PRICE,LOW_PRICE,LAST_PRICE,CLOSE_PRICE,AVG_PRICE,TTL_TRD_QNTY,TURNOVER_LACS,NO_OF_TRADES,DELIV_QTY,DELIV_PER\n'
    for idx, d in enumerate(days):
        lines = [header]
        ds = _bhav_date(d)
        for s_i, sym in enumerate(syms):
            if sym == 'GOODVCP':
                # Smooth uptrend then crisp tight 10D contraction + dry volume + rising delivery
                if idx < n_days - 30:
                    c = 100.0 + idx * 0.6
                    rng = 3.0
                    vol = 600000
                    deliv = 42.0
                elif idx < n_days - 20:
                    c = 238.0 + (idx % 3 - 1) * 5.0
                    rng = 8.0
                    vol = 540000
                    deliv = 52.0
                elif idx < n_days - 10:
                    c = 240.0 + (idx % 2) * 2.5
                    rng = 4.0
                    vol = 390000
                    deliv = 55.0
                else:
                    c = 242.0 + (idx % 2) * 0.8
                    rng = 1.2
                    vol = 225000  # Dry-up
                    deliv = 58.0
                o, h, l = c - rng * 0.3, c + rng * 0.5, c - rng * 0.5
                prev_c = c * 0.998
            elif sym == 'FAILHI':
                # Strong prior uptrend, crossed pivot 2 days ago, then crashed back below pivot
                if idx < n_days - 4:
                    c = 100.0 + idx * 0.9
                    h, l = c + 1.5, c - 1.5
                elif idx == n_days - 3:
                    # Pivot breakout day
                    c = 340.0
                    h, l = 342.0, 332.0
                elif idx == n_days - 2:
                    c = 336.0
                    h, l = 338.0, 333.0
                else:
                    # Failed back below pivot
                    c = 324.0
                    h, l = 333.0, 322.0
                o, vol, deliv, prev_c = c + 0.5, 400000, 35.0, c * 1.01
            else:
                if weak_regime:
                    c = max(40.0, 200.0 - idx * 0.45 + (s_i % 5))
                    o, h, l = c * 0.995, c * 1.015, c * 0.985
                else:
                    # Realistic noisy uptrend (~27% annualized vol, not an 81% panic sawtooth)
                    wave = ((idx * 3 + s_i) % 7 - 3) * 0.005
                    c = (80.0 + idx * (0.25 + (s_i % 10) * 0.02)) * (1.0 + wave)
                    o, h, l = c * 0.992, c * 1.015, c * 0.985
                vol = 250000
                deliv = 45.0
                prev_c = c * 0.997
            tl = (c * vol) / 100000.0  # turnover in lakhs (> 200 lakhs = > 2 cr)
            lines.append(f'{sym},EQ,{ds},{prev_c:.2f},{o:.2f},{h:.2f},{l:.2f},{c:.2f},{c:.2f},{c:.2f},{vol},{tl:.2f},500,{int(vol*deliv/100)},{deliv:.1f}\n')
        (bhav / _bhav_name(d)).write_text(''.join(lines), encoding='utf-8')
    return days


def _write_fake_index(html_path: Path) -> None:
    """Create automated-feed fixtures; the HTML intentionally contains no MCapital data."""
    html_path.write_text('<html><body></body></html>', encoding='utf-8')
    fundamentals = {
        'schema': 1, 'source': 'NSE XBRL test fixture', 'latest_filed': '2026-11-13',
        'results_qe': '2026-09-30', 'holdings_qe': '2026-09-30',
        'q': {
            'GOODVCP': [
                ['2026-09-30', 500, 80, 8.0, 120, 24],
                ['2026-06-30', 460, 70, 7.0, 105, 22],
                ['2025-09-30', 380, 52, 5.2, 76, 20],
            ],
            'FAILHI': [
                ['2026-09-30', 300, 40, 4.0, 60, 20],
                ['2025-09-30', 220, 25, 2.5, 40, 18],
            ],
        },
        'meta': {
            'GOODVCP': {'name': 'Good VCP Ltd', 'shares': 100000000, 'ttm_eps': 28, 'filed': '2026-11-13', 'basis': 'Consolidated'},
            'FAILHI': {'name': 'Fail Breakout Ltd', 'shares': 100000000, 'ttm_eps': 20, 'filed': '2026-11-13', 'basis': 'Consolidated'},
        },
        'h': {
            'GOODVCP': [['2026-09-30', 60.0, 14.0, 11.0, 15.0, '2026-11-13', None],
                        ['2026-06-30', 60.0, 13.0, 10.5, 16.5, '2026-08-14', None]]
        },
        'pledge': {}, 'errors': []
    }
    events = {'schema': 1, 'events': [
        {'symbol': 'GOODVCP', 'date': '2026-12-10', 'tags': ['order_win'],
         'summary': 'Won a disclosed order.', 'url': 'https://www.nseindia.com/test.pdf'}
    ]}
    (html_path.parent / 'live-fundamentals.json').write_text(json.dumps(fundamentals), encoding='utf-8')
    (html_path.parent / 'live-events.json').write_text(json.dumps(events), encoding='utf-8')


class DailyPickerTests(unittest.TestCase):
    def test_strong_regime_picks_and_excludes_failed_breakout(self):
        with tempfile.TemporaryDirectory() as tmp:
            t = Path(tmp)
            _write_synthetic_market(t / 'pm', weak_regime=False, include_failed=True, n_days=260)
            _write_fake_index(t / 'index.html')
            out = t / 'daily_picks.json'
            hist = t / 'history.json'
            rep = generate_daily_picks(t / 'pm', t / 'index.html', out, hist, None)
            self.assertEqual(rep['data_status'], 'FRESH')
            self.assertEqual(rep['market_regime']['label'], 'Strong')
            tech_syms = [p['symbol'] for p in rep['technical_alpha']['picks']]
            bo_syms = [p['symbol'] for p in rep['categories']['breakout_ready']]
            fund_syms = [p['symbol'] for p in rep['fundamental_alpha']['picks']]
            fail_syms = [p['symbol'] for p in rep['recently_invalidated']]
            self.assertIn('GOODVCP', bo_syms, 'GOODVCP must lead Breakout Ready category')
            self.assertEqual(bo_syms[0], 'GOODVCP')
            self.assertIn('GOODVCP', fund_syms)
            self.assertNotIn('FAILHI', tech_syms, 'Failed breakout must NEVER enter Technical Alpha picks')
            self.assertNotIn('FAILHI', bo_syms, 'Failed breakout must NEVER enter Breakout Ready')
            self.assertIn('FAILHI', fail_syms, 'Failed breakout should appear in recently_invalidated')
            # Confirm zero raw OHLCV array leaked
            self.assertNotIn('ohlcv', out.read_text().lower())
            # Append-only history preserves original entry
            self.assertGreater(rep['selection_history']['total_recorded'], 0)
            rep2 = generate_daily_picks(t / 'pm', t / 'index.html', out, hist, None)
            self.assertEqual(rep2['selection_history']['total_recorded'], rep['selection_history']['total_recorded'])

    def test_weak_regime_outputs_zero_technical_picks(self):
        with tempfile.TemporaryDirectory() as tmp:
            t = Path(tmp)
            _write_synthetic_market(t / 'pm', weak_regime=True, include_failed=False, n_days=260)
            _write_fake_index(t / 'index.html')
            rep = generate_daily_picks(t / 'pm', t / 'index.html', t / 'out.json', t / 'h.json', None)
            self.assertEqual(rep['market_regime']['label'], 'Weak')
            self.assertEqual(len(rep['technical_alpha']['picks']), 0)
            self.assertEqual(len(rep['high_confluence']['picks']), 0)
            self.assertIn('NO HIGH-CONVICTION', rep['technical_alpha']['message'])

    def test_missing_market_suppresses_synthetic_fallback(self):
        with tempfile.TemporaryDirectory() as tmp:
            t = Path(tmp)
            _write_fake_index(t / 'index.html')
            rep = generate_daily_picks(t / 'nonexistent', t / 'index.html', t / 'out.json', None, None)
            self.assertEqual(rep['data_status'], 'UNAVAILABLE')
            self.assertEqual(len(rep['technical_alpha']['picks']), 0)

    def test_canonical_risk_calculation_jswsteel_regression(self):
        # User regression example: JSWSTEEL close 1309.40, pivot 1360.60, stop 1271.66
        self.assertEqual(calc_risk_pct(1309.40, 1271.66), 2.88)
        self.assertEqual(calc_risk_pct(1360.60, 1271.66), 6.54)
        # DIVISLAB: close 12929.0, stop 12023.97 -> 7.00% (old formula falsely returned 7.5%)
        self.assertEqual(calc_risk_pct(12929.0, 12023.97), 7.00)
        # Invalid long stops return None
        self.assertIsNone(calc_risk_pct(100.0, 105.0))
        self.assertIsNone(calc_risk_pct(0.0, 90.0))

    def test_top_level_quality_score_and_adaptive_regime_history(self):
        with tempfile.TemporaryDirectory() as tmp:
            t = Path(tmp)
            _write_synthetic_market(t / 'pm', weak_regime=False, include_failed=True, n_days=260)
            _write_fake_index(t / 'index.html')
            rep = generate_daily_picks(t / 'pm', t / 'index.html', t / 'out.json', t / 'h.json', None)
            self.assertIn('adaptive_state', rep['market_regime'])
            self.assertGreaterEqual(len(rep['market_regime'].get('history_30d', [])), 20)
            self.assertEqual(set(rep['categories'].keys()), {
                'early_leaders', 'breakout_ready', 'exceptional_winners',
                'fundamental_transformations', 'avoid_failure_risk',
            })
            for p in rep['technical_alpha']['picks']:
                self.assertIsNotNone(p.get('quality_score'))
                self.assertEqual(p['quality_score'], p['rank_components']['quality_score'])
                self.assertIsNotNone(p.get('risk_from_close_pct'))
                self.assertEqual(p['risk_pct'], calc_risk_pct(p['close'], p['stop_ref']))

    def test_below_baseline_analogue_is_held_out_not_forced(self):
        real_analogues = Path(__file__).resolve().parent / 'reports' / 'analogues_index.json'
        self.assertTrue(real_analogues.is_file())
        with tempfile.TemporaryDirectory() as tmp:
            t = Path(tmp)
            _write_synthetic_market(t / 'pm', weak_regime=False, include_failed=True, n_days=260)
            _write_fake_index(t / 'index.html')
            # Inject a deliberately poor Strong-regime bucket for VCP/TIGHT10/etc. via temp analogues copy
            an = json.loads(real_analogues.read_text(encoding='utf-8'))
            for k in list(an['by_dna_tier'].keys()):
                if '|Strong|' in k:
                    an['by_dna_tier'][k]['hit_20_60d'] = 20.0
                    an['by_dna_tier'][k]['n'] = 250
            for k in list(an['by_setup_regime'].keys()):
                if '|Strong' in k:
                    an['by_setup_regime'][k]['hit_20_60d'] = 20.0
                    an['by_setup_regime'][k]['n'] = 250
            tmp_an = t / 'an.json'
            tmp_an.write_text(json.dumps(an), encoding='utf-8')
            rep = generate_daily_picks(t / 'pm', t / 'index.html', t / 'out.json', t / 'h.json', tmp_an)
            self.assertEqual(len(rep['technical_alpha']['picks']), 0, 'Must NOT force picks when every candidate trails regime baseline')
            self.assertEqual(rep['technical_alpha']['status'], 'EMPTY')
            self.assertGreater(len(rep['below_baseline_excluded']), 0)
            self.assertTrue(any(x['risk_kind'] == 'BELOW_BASELINE_ANALOGUE' for x in rep['categories']['avoid_failure_risk']))

    def test_adaptive_regime_and_wilson_ci(self):
        det = classify_adaptive_regime(pct_abv20=0.37, pct_abv50=0.508, pct_abv200=0.502, chg_abv20_5d=-0.118, pct_abv50_10=0.55, med_ret5=-1.31)
        self.assertEqual(det['label'], 'Mixed')
        self.assertEqual(det['adaptive_state'], 'Deteriorating market')
        self.assertEqual(det['exposure_cap_pct'], 25)
        ci = wilson_ci_95(20.8, 197)
        self.assertTrue(ci and 15.0 <= ci[0] <= 16.5 and 26.0 <= ci[1] <= 27.5)

    def test_decision_funnel_state_separation_and_version_isolated_history(self):
        with tempfile.TemporaryDirectory() as tmp:
            t = Path(tmp)
            _write_synthetic_market(t / 'pm', weak_regime=False, include_failed=True, n_days=260)
            _write_fake_index(t / 'index.html')
            hist = t / 'history.json'
            # Seed mixed legacy versions with duplicate (symbol, date) across buckets
            hist.write_text(json.dumps({
                'schema': 2,
                'model_version': 'ALPHA-PICKER-v2.0',
                'records': [
                    {'date': '2026-12-01', 'bucket': 'technical', 'symbol': 'DUPCO', 'entry_ref_close': 100, 'model_version': 'ALPHA-PICKER-v2.0', 'outcomes': {'5d': 4.0}},
                    {'date': '2026-12-01', 'bucket': 'confluence', 'symbol': 'DUPCO', 'entry_ref_close': 100, 'model_version': 'ALPHA-PICKER-v2.0', 'outcomes': {'5d': 4.0}},
                    {'date': '2026-12-02', 'bucket': 'technical', 'symbol': 'OTHCO', 'entry_ref_close': 100, 'model_version': 'ALPHA-PICKER-v2.1', 'outcomes': {'5d': -2.0}},
                ],
            }), encoding='utf-8')
            rep = generate_daily_picks(t / 'pm', t / 'index.html', t / 'out.json', hist, None)
            self.assertIn('decision_funnel', rep)
            self.assertGreater(rep['decision_funnel']['eligible_universe'], 0)
            for p in rep['technical_alpha']['picks']:
                self.assertIn(p.get('quality_tier'), {'HIGH', 'STANDARD', 'RESEARCH_ONLY'})
                self.assertIn(p.get('readiness'), {'CONFIRMED_CLOSE', 'RETEST_HOLD', 'PRE_BREAKOUT', 'CONTRACTING', 'EMERGING', 'EXTENDED', 'BLOCKED'})
                self.assertIn(p.get('entry_permission'), {'PENDING_NEXT_OPEN', 'WATCH', 'BLOCKED_REGIME', 'BLOCKED_BELOW_BASELINE', 'BLOCKED_RISK', 'BLOCKED_EXTENDED', 'RESEARCH_ONLY'})
            by_v = rep['selection_history']['by_version']
            self.assertEqual(by_v['ALPHA-PICKER-v2.0']['unique_pairs'], 1, 'DUPCO across technical+confluence must dedupe to 1 pair')
            self.assertEqual(by_v['ALPHA-PICKER-v2.0']['horizons']['5d']['n'], 1)
            self.assertEqual(by_v['ALPHA-PICKER-v2.1']['horizons']['5d']['n'], 1)
            self.assertIn('first_published_at_utc', rep['selection_history']['recent'][0])
            self.assertIn('backfilled', rep['selection_history']['recent'][0])

    def test_experiment_harness_holdout_seal_and_synthetic_run(self):
        exp_dir = Path(__file__).resolve().parent / 'experiments'
        sys.path.insert(0, str(exp_dir))
        import run_experiments as RE
        # Must abort on 2024+ holdout rows
        with self.assertRaises(ValueError):
            RE.assert_pre_holdout([{'date': '2024-01-01'}], 'date')
        with self.assertRaises(ValueError):
            RE.run_alpha_exp_001([{'signal_date': '2024-02-01'}], pit_fund_available=False)
        # Missing PIT filings must return Insufficient evidence honestly
        res_no_pit = RE.run_alpha_exp_001([], pit_fund_available=False)
        self.assertEqual(res_no_pit['status'], 'Insufficient evidence')
        # Paired synthetic fixture runs cleanly
        alpha_rows, swing_pairs = RE.make_synthetic_fixtures()
        res_a = RE.run_alpha_exp_001(alpha_rows, pit_fund_available=True)
        self.assertEqual(res_a['status'], 'Shadow test')
        res_s = RE.run_swing_exp_001_paired(swing_pairs)
        self.assertEqual(res_s['n_pairs'], 110)
        self.assertEqual(res_s['status'], 'Shadow test')
        # Gate rejects negative 2x expectancy when n >= 100
        self.assertEqual(RE.gate_label(120, 60, 3, 0.1, -0.05), 'Rejected')
        self.assertEqual(RE.gate_label(40, 20, 3, 0.2, 0.1), 'Insufficient evidence')
        self.assertEqual(RE.gate_label(120, 60, 3, 0.1, 0.05, 60, 30), 'Ready for review')

    def test_ledger_reconciliation_overlap_flat_pending_disputed(self):
        with tempfile.TemporaryDirectory() as tmp:
            t = Path(tmp)
            _write_synthetic_market(t / 'pm', weak_regime=False, include_failed=True, n_days=260)
            _write_fake_index(t / 'index.html')
            hist = t / 'history.json'
            hist.write_text(json.dumps({
                'schema': 2,
                'model_version': 'ALPHA-PICKER-v2.0',
                'records': [
                    {'date': '2026-11-01', 'bucket': 'technical', 'symbol': 'A', 'entry_ref_close': 100, 'model_version': 'ALPHA-PICKER-v2.0', 'outcomes': {'5d': 2.0}},
                    {'date': '2026-11-01', 'bucket': 'confluence', 'symbol': 'A', 'entry_ref_close': 100, 'model_version': 'ALPHA-PICKER-v2.0', 'outcomes': {'5d': 2.0}},
                    {'date': '2026-11-01', 'bucket': 'technical', 'symbol': 'B', 'entry_ref_close': 100, 'model_version': 'ALPHA-PICKER-v2.0', 'outcomes': {'5d': -1.0}},
                    {'date': '2026-11-01', 'bucket': 'technical', 'symbol': 'C', 'entry_ref_close': 100, 'model_version': 'ALPHA-PICKER-v2.0', 'outcomes': {'5d': 0.0}},
                    {'date': '2026-11-02', 'bucket': 'technical', 'symbol': 'D', 'entry_ref_close': 100, 'model_version': 'ALPHA-PICKER-v2.0', 'outcomes': {}},
                    {'date': '2026-11-03', 'bucket': 'technical', 'symbol': 'E', 'entry_ref_close': 100, 'model_version': 'ALPHA-PICKER-v2.0', 'outcomes': {'5d': 2.0}},
                    {'date': '2026-11-03', 'bucket': 'confluence', 'symbol': 'E', 'entry_ref_close': 100, 'model_version': 'ALPHA-PICKER-v2.0', 'outcomes': {'5d': -2.0}},
                ],
            }), encoding='utf-8')
            rep1 = generate_daily_picks(t / 'pm', t / 'index.html', t / 'out.json', hist, None)
            rep2 = generate_daily_picks(t / 'pm', t / 'index.html', t / 'out.json', hist, None)
            self.assertEqual(rep1['selection_history']['total_recorded'], rep2['selection_history']['total_recorded'], 'Double rebuild must be idempotent')
            v20 = rep1['selection_history']['by_version']['ALPHA-PICKER-v2.0']
            self.assertEqual(v20['bucket_rows'], 7)
            self.assertEqual(v20['unique_pairs'], 5)
            self.assertEqual(v20['duplicate_bucket_rows_removed'], 2)
            self.assertEqual(v20['disputed_pairs'], 1)
            h5 = v20['horizons']['5d']
            self.assertEqual(h5['n'], 3)
            self.assertEqual(h5['pos_count'], 1)
            self.assertEqual(h5['flat_count'], 1)
            self.assertEqual(h5['neg_count'], 1)
            self.assertEqual(h5['pending_count'], 1)
            self.assertEqual(h5['disputed_count'], 1)
            self.assertEqual(h5['hit_pos_pct'], 33.3)
            self.assertEqual(rep1['selection_history']['active_version'], 'ALPHA-PICKER-v2.4')


if __name__ == '__main__':
    unittest.main()
