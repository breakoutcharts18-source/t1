"""Comprehensive synthetic unit tests for Project ALPHA v2 research infrastructure."""
import tempfile
import unittest
from pathlib import Path

from costs import CostModel, conservative_stop_target_fill, is_tradable_bar
from forward import append_signal, verify_chain
from monitor import assess_strategy_health, population_stability_index
from portfolio_sim import simulate_portfolio
from stats_validation import bh_fdr, block_bootstrap_ci, deflated_sharpe_ratio, holm_bonferroni, purged_splits


class CostAndExecutionTests(unittest.TestCase):
    def test_statutory_indian_costs_and_liquidity_tiers(self):
        cm = CostModel()
        rt_large = cm.round_trip_bps(100_000, 1e9)
        rt_small = cm.round_trip_bps(100_000, 2e7)
        self.assertGreater(rt_large, 30.0)
        self.assertGreater(rt_small, rt_large)
        cm2 = CostModel(multiplier=2.0)
        self.assertGreater(cm2.buy_cost(100_000, 1e8), cm.buy_cost(100_000, 1e8))

    def test_circuit_lock_and_gap_fills(self):
        self.assertFalse(is_tradable_bar(100, 100, 100, 100, 5000))  # Locked circuit
        self.assertFalse(is_tradable_bar(100, 102, 99, 101, 0))      # Zero volume
        self.assertTrue(is_tradable_bar(100, 102, 99, 101, 1000))
        # Stop wins over target on ambiguous same-day bar
        self.assertEqual(conservative_stop_target_fill(100, 115, 90, 95, 110, is_entry_bar=False), ('stop', 95))
        # Overnight gap below stop fills at open, never at stop
        self.assertEqual(conservative_stop_target_fill(88, 96, 85, 95, 110, is_entry_bar=False), ('stop_gap', 88))


class PortfolioLedgerTests(unittest.TestCase):
    def test_uncapped_winner_and_circuit_delay(self):
        dates = [f'2020-01-{i:02d}' for i in range(1, 16)]
        bars = {}
        for i, d in enumerate(dates):
            px = 100.0 * (1.055 ** i)
            # Lock day 10 as circuit (high==low) to ensure exit waits until day 11!
            if i == 10:
                bars[d] = {'A': (px, px, px, px, 1000, 1.0, px, 2.0, 100.0, 5e8)}
            else:
                bars[d] = {'A': (px, px * 1.02, px * 0.98, px, 10000, 1.0, px, 2.0, 100.0, 5e8)}
        sigs = {dates[0]: [{'symbol': 'A', 'sig_close': 100.0, 'atr14': 2.0}]}
        res = simulate_portfolio(dates, bars, sigs, max_positions=1, max_pos_weight=1.0, exit_mode='time', max_hold=9, stop_mode='fixed_pct', fixed_stop_pct=0.05)
        self.assertEqual(res['summary']['trades'], 1)
        t = res['trades'][0]
        self.assertGreater(t['r_mult'], 10.0, 'Right-tail R must NOT be truncated at 10R')
        self.assertEqual(t['exit_date'], dates[11], 'Locked circuit bar must defer exit to next tradable session')
        self.assertGreater(res['summary']['locked_exit_delays'], 0)
        self.assertGreater(res['summary']['total_return_pct'], 60.0)

    def test_anomaly_gap_and_demerger_quarantine(self):
        # Simulate a stock that sits flat, disappears for 4 months (EQ->BE->EQ gap), then reopens +522%
        dates = [f'2020-12-{i:02d}' for i in range(1, 6)] + [f'2021-04-{i:02d}' for i in range(26, 30)]
        bars = {}
        for i, d in enumerate(dates):
            if d.startswith('2020-12'):
                bars[d] = {'A': (100.0, 102.0, 99.0, 100.0, 10000, 1.0, 100.0, 2.0, 100.0, 5e8)}
            else:
                px = 622.3  # +522.3% jump across 140-day gap
                bars[d] = {'A': (px, px * 1.01, px * 0.99, px, 10000, 1.0, px, 5.0, 300.0, 5e8)}
        sigs = {dates[0]: [{'symbol': 'A', 'sig_close': 100.0, 'atr14': 2.0}]}
        # Raw mode reproduces the fake windfall
        raw = simulate_portfolio(dates, bars, sigs, max_positions=1, max_pos_weight=1.0, exit_mode='time', max_hold=5, anomaly_quarantine=False)
        self.assertGreater(raw['summary']['total_return_pct'], 400.0)
        self.assertEqual(raw['summary']['anomaly_exits'], 0)
        # Quarantined mode neutralizes the fake windfall and counts the anomaly exit
        clean = simulate_portfolio(dates, bars, sigs, max_positions=1, max_pos_weight=1.0, exit_mode='time', max_hold=5, anomaly_quarantine=True)
        self.assertEqual(clean['summary']['anomaly_exits'], 1)
        self.assertLess(abs(clean['summary']['total_return_pct']), 5.0)
        self.assertEqual(clean['trades'][0]['reason'], 'anomaly_gap_quarantine')


class ValidationStatsTests(unittest.TestCase):
    def test_fdr_and_holm(self):
        qs = bh_fdr([0.001, 0.01, 0.04, 0.20, 0.80])
        self.assertLess(qs[0], 0.01)
        self.assertGreaterEqual(qs[4], 0.79)
        hs = holm_bonferroni([0.001, 0.01, 0.04])
        self.assertLess(hs[0], 0.01)
        self.assertGreaterEqual(hs[2], 0.04)

    def test_deflated_sharpe_penalizes_trials(self):
        rets = [0.008, -0.006, 0.005, -0.004, 0.003, -0.002] * 42
        d1 = deflated_sharpe_ratio(rets, n_trials=1)
        d50 = deflated_sharpe_ratio(rets, n_trials=50)
        self.assertGreater(d1['dsr'], d50['dsr'])
        self.assertGreater(d50['sr_star_ann'], 0.0)

    def test_purged_splits_and_bootstrap(self):
        dates = [f'2020-{(i//25)+1:02d}-{(i%25)+1:02d}' for i in range(200)]
        sp = purged_splits(dates, n_folds=3, embargo_days=10)
        self.assertEqual(len(sp), 3)
        for tr, te in sp:
            self.assertLess(tr[-1], te[0])
        lo, hi = block_bootstrap_ci([0.01, 0.02, 0.015, 0.005] * 20, block=5, draws=400)
        self.assertGreater(lo, 0.0)
        self.assertGreater(hi, lo)


class ForwardAndMonitorTests(unittest.TestCase):
    def test_forward_hash_chain_and_tamper_detection(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / 'fwd.jsonl'
            base = dict(strategy_version='ALPHA-TEST-1', signal_date='2026-12-21', symbol='TEST', setup='52WH', market_regime='Strong', entry_rule='next_open', stop_rule='7pct', exit_rule='sma20')
            append_signal(p, base)
            append_signal(p, dict(base, symbol='TEST2'))
            ok, n, msg = verify_chain(p)
            self.assertTrue(ok, msg)
            self.assertEqual(n, 2)
            # Tamper with record 0
            text = p.read_text().replace('TEST2', 'FAKE2')
            p.write_text(text)
            ok2, _, _ = verify_chain(p)
            self.assertFalse(ok2)

    def test_deterioration_monitor(self):
        healthy = assess_strategy_health([0.01] * 50 + [-0.005] * 50, [0.005] * 25, 0.4, 0.42, -15.0, -5.0, 0.05)
        self.assertEqual(healthy['status'], 'HEALTHY')
        bad = assess_strategy_health([0.02, 0.01] * 40, [-0.03, -0.02] * 20, 0.35, 0.58, -15.0, -22.0, 0.35)
        self.assertIn(bad['status'], ('REDUCE', 'SUSPEND'))
        self.assertFalse(bad['auto_mutated'])
        self.assertGreater(population_stability_index([float(i) for i in range(100)], [float(i + 80) for i in range(100)]), 0.25)


if __name__ == '__main__':
    unittest.main()
