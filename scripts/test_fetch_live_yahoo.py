#!/usr/bin/env python3
"""Unit tests for scripts/fetch_live_yahoo.py (offline, deterministic)."""
from __future__ import annotations

from datetime import datetime, timezone
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fetch_live_yahoo as mod


class TestFetchLiveYahoo(unittest.TestCase):
    def test_market_window_ist(self) -> None:
        # Monday 2026-12-21 04:00 UTC = 09:30 IST (open)
        self.assertTrue(mod.is_nse_market_window(datetime(2026, 12, 21, 4, 0, tzinfo=timezone.utc)))
        self.assertTrue(mod.is_nse_cash_open(datetime(2026, 12, 21, 4, 0, tzinfo=timezone.utc)))
        # Monday 03:35 UTC = 09:05 IST (in 15m pad window, not cash open)
        self.assertTrue(mod.is_nse_market_window(datetime(2026, 12, 21, 3, 35, tzinfo=timezone.utc)))
        self.assertFalse(mod.is_nse_cash_open(datetime(2026, 12, 21, 3, 35, tzinfo=timezone.utc)))
        # Monday 12:00 UTC = 17:30 IST (closed)
        self.assertFalse(mod.is_nse_market_window(datetime(2026, 12, 21, 12, 0, tzinfo=timezone.utc)))
        # Sunday 05:00 UTC = 10:30 IST (weekend closed)
        self.assertFalse(mod.is_nse_market_window(datetime(2026, 12, 20, 5, 0, tzinfo=timezone.utc)))

    def test_symbol_normalization(self) -> None:
        self.assertEqual(mod.yahoo_symbol("reliance"), "RELIANCE.NS")
        self.assertEqual(mod.yahoo_symbol("M&M"), "M&M.NS")
        self.assertEqual(mod.yahoo_symbol("^NSEI"), "^NSEI")
        self.assertEqual(mod.yahoo_symbol("TCS.NS"), "TCS.NS")
        self.assertEqual(mod.yahoo_symbol("DEMO-FOO"), "")
        self.assertEqual(mod.yahoo_symbol("BAD SYMBOL"), "")
        self.assertEqual(mod.canonical_symbol("RELIANCE.NS"), "RELIANCE")
        self.assertEqual(mod.canonical_symbol("^NSEI"), "^NSEI")

    def test_parse_spark_payload(self) -> None:
        payload = {
            "spark": {
                "result": [
                    {
                        "symbol": "^NSEI",
                        "response": [
                            {
                                "meta": {
                                    "regularMarketPrice": 25280.4,
                                    "previousClose": 25300.0,
                                    "regularMarketDayHigh": 25350.0,
                                    "regularMarketDayLow": 25210.0,
                                    "regularMarketVolume": 0,
                                    "regularMarketTime": 1798106887,
                                }
                            }
                        ],
                    },
                    {
                        "symbol": "RELIANCE.NS",
                        "response": [
                            {
                                "meta": {
                                    "regularMarketPrice": 1228.8,
                                    "chartPreviousClose": 1235.0,
                                    "regularMarketChangePercent": -0.502,
                                    "regularMarketDayHigh": 1235.6,
                                    "regularMarketDayLow": 1223.0,
                                    "regularMarketVolume": 9095754,
                                    "regularMarketTime": 1798106887,
                                }
                            }
                        ],
                    },
                    {
                        "symbol": "ZERO.NS",
                        "response": [{"meta": {"regularMarketPrice": 0}}],
                    },
                ]
            }
        }
        indices, quotes = mod.parse_spark_payload(payload)
        self.assertIn("^NSEI", indices)
        self.assertEqual(indices["^NSEI"][7], "NIFTY 50")
        self.assertAlmostEqual(indices["^NSEI"][2], -0.08, places=2)
        self.assertEqual(quotes["RELIANCE"][0], 1228.8)
        self.assertEqual(quotes["RELIANCE"][2], -0.5)
        self.assertEqual(quotes["RELIANCE"][5], 9095754)
        self.assertNotIn("ZERO", quotes)

    def test_merge_preserves_prior_quotes_without_fake_timestamps(self) -> None:
        prev = {
            "schema": mod.SCHEMA,
            "indices": {"^NSEI": [25000.0, 24900.0, 0.4, 25050.0, 24890.0, 0, 1798000000, "NIFTY 50"]},
            "quotes": {
                "TCS": [2500.0, 2480.0, 0.81, 2510.0, 2475.0, 12345, 1798000000],
                "INFY": [1500.0, 1490.0, 0.67, 1510.0, 1488.0, 54321, 1798000000],
            },
        }
        merged = mod.merge_snapshots(
            prev,
            {},
            {"TCS": [2512.0, 2480.0, 1.29, 2520.0, 2475.0, 20000, 1798106887]},
            requested_count=3,
            failed_batches=1,
            total_batches=2,
            eod_latest="2026-12-24",
            now_utc=datetime(2026, 12, 24, 10, 10, tzinfo=timezone.utc),
        )
        self.assertEqual(merged["quotes"]["TCS"][0], 2512.0)
        self.assertEqual(merged["quotes"]["INFY"][6], 1798000000)  # original ts preserved!
        self.assertEqual(merged["updatedCount"], 1)
        self.assertEqual(merged["totalCount"], 3)

    def test_load_symbols_orders_by_turnover_and_prepends_indices(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "radar.json"
            p.write_text(
                json.dumps(
                    {
                        "latest": "2026-12-24",
                        "metrics": [
                            {"symbol": "SMALL", "turn": 1.2},
                            {"symbol": "BIG", "turn": 400.5},
                            {"symbol": "DEMO-X", "turn": 999},
                        ],
                    }
                ),
                encoding="utf-8",
            )
            syms, latest, closes = mod.load_symbols(radar_file=str(p))
            self.assertEqual(latest, "2026-12-24")
            self.assertEqual(syms[: len(mod.INDICES)], [x[0] for x in mod.INDICES])
            self.assertEqual(syms[len(mod.INDICES) :], ["BIG.NS", "SMALL.NS"])
            self.assertIsInstance(closes, dict)

    def test_filter_eod_mismatches_drops_index_collision(self) -> None:
        kept, dropped = mod.filter_eod_mismatches(
            {
                "NV20": [12341.9, 12424.0, -0.66, 12400, 12300, 0, 1798106887],
                "SBCL": [385.4, 1165.4, -66.93, 390, 380, 10000, 1798106887],
                "RELIANCE": [1228.8, 1235.0, -0.5, 1235.6, 1223.0, 9095754, 1798106887],
            },
            {"NV20": 14.52, "SBCL": 385.4, "RELIANCE": 1228.8},
        )
        self.assertNotIn("NV20", kept)
        self.assertIn("SBCL", kept)
        self.assertIn("RELIANCE", kept)
        self.assertEqual(len(dropped), 1)
        self.assertEqual(dropped[0]["symbol"], "NV20")

    def test_index_history_and_regime_context_summaries(self) -> None:
        # 260 ascending trading sessions for Nifty 500
        base_ts = 1760000000
        ts_list = [base_ts + i * 86400 for i in range(260)]
        closes = [20000.0 + i * 15.0 for i in range(260)]
        highs = [c + 80.0 for c in closes]
        payload = {
            "chart": {
                "result": [
                    {
                        "timestamp": ts_list,
                        "indicators": {"quote": [{"close": closes, "high": highs}]},
                    }
                ]
            }
        }
        bars = mod.parse_index_history_series(payload)
        self.assertEqual(len(bars), 260)
        n500 = mod.summarize_nifty500(bars)
        assert n500 is not None
        self.assertEqual(n500["symbol"], "^CRSLDX")
        self.assertEqual(n500["trend"], "Above 50 & 200 DMA")
        self.assertGreater(n500["vsSma50Pct"], 0)
        self.assertGreater(n500["vsSma200Pct"], 0)
        self.assertLessEqual(n500["off52whPct"], 0)

        # India VIX bars: 259 at 14.0..18.0, latest low at 12.6
        vix_bars = [(bars[i][0], 12.6 if i == 259 else 14.0 + (i % 6), None) for i in range(260)]
        vix = mod.summarize_india_vix(vix_bars)
        assert vix is not None
        self.assertEqual(vix["band"], "Low")
        self.assertLess(vix["pctRank1y"], 5.0)

        # TTL throttling: same session + <6h skips refresh; stale or new session refreshes
        prev = {
            "schema": mod.SCHEMA,
            "regimeContext": {
                "source": "yahoo-chart-2y",
                "fetchedAt": "2026-12-25T10:00:00Z",
                "nifty500": n500,
                "indiaVix": vix,
            },
        }
        self.assertFalse(
            mod.should_refresh_regime_context(
                prev, n500["asOf"], datetime(2026, 12, 25, 12, 0, tzinfo=timezone.utc)
            )
        )
        self.assertTrue(
            mod.should_refresh_regime_context(
                prev, n500["asOf"], datetime(2026, 12, 25, 17, 0, tzinfo=timezone.utc)
            )
        )
        self.assertTrue(
            mod.should_refresh_regime_context(
                prev, "2099-01-01", datetime(2026, 12, 25, 11, 0, tzinfo=timezone.utc)
            )
        )

    def test_market_window_status_calendar_and_cutoff(self) -> None:
        # 2026-12-29 10:46 UTC = 16:16 IST (delayed run 52504049606 after cutoff)
        ok, reason = mod.market_window_status(datetime(2026, 12, 29, 10, 46, tzinfo=timezone.utc))
        self.assertFalse(ok)
        self.assertIn("after_cutoff", reason)
        # Exchange holiday (Christmas 2026-12-25) at 10:00 IST
        ok, reason = mod.market_window_status(datetime(2026, 12, 25, 4, 30, tzinfo=timezone.utc))
        self.assertFalse(ok)
        self.assertIn("exchange_holiday", reason)
        # Special regular session (2026-02-01 Sunday Budget session) at 10:00 IST
        ok, reason = mod.market_window_status(datetime(2026, 2, 1, 4, 30, tzinfo=timezone.utc))
        self.assertTrue(ok)
        self.assertEqual(reason, "special_session")

    def test_outcomes_unchanged_stale_row_future_and_recovery(self) -> None:
        now = datetime(2026, 12, 29, 6, 0, tzinfo=timezone.utc)
        base_ts = int(now.timestamp()) - 300
        prev = {
            "schema": mod.SCHEMA,
            "fetchedAt": "2026-12-29T05:50:00Z",
            "quotes": {"TCS": [3500.0, 3490.0, 0.29, 3510.0, 3480.0, 1000, base_ts]},
            "indices": {},
        }
        # Unchanged response -> no_newer_rows, fetchedAt MUST NOT advance
        same = mod.merge_snapshots(
            prev, {}, {"TCS": [3500.0, 3490.0, 0.29, 3510.0, 3480.0, 1000, base_ts]},
            requested_count=1, failed_batches=0, total_batches=1, now_utc=now,
        )
        self.assertEqual(same["outcome"], "no_newer_rows")
        self.assertEqual(same["fetchedAt"], "2026-12-29T05:50:00Z")
        self.assertEqual(same["lastAttemptAt"], "2026-12-29T06:00:00Z")
        # Stale per-symbol row + future quote rejected
        mixed = mod.merge_snapshots(
            prev, {},
            {
                "TCS": [3400.0, 3490.0, -2.5, 3510.0, 3400.0, 900, base_ts - 600],
                "FUT": [100.0, 99.0, 1.0, 101.0, 99.0, 500, int(now.timestamp()) + 900],
            },
            requested_count=2, failed_batches=0, total_batches=1, now_utc=now,
        )
        self.assertEqual(mixed["quotes"]["TCS"][0], 3500.0)
        self.assertNotIn("FUT", mixed["quotes"])
        self.assertEqual(mixed["olderSkippedCount"], 1)
        self.assertEqual(mixed["rejectedFutureCount"], 1)
        # Provider failed
        failed = mod.merge_snapshots(
            prev, {}, {}, requested_count=2, failed_batches=2, total_batches=2, now_utc=now,
        )
        self.assertEqual(failed["outcome"], "provider_failed")
        # Partial recovery advances lastObservationAt
        rec = mod.merge_snapshots(
            prev, {}, {"TCS": [3515.0, 3490.0, 0.72, 3520.0, 3480.0, 1500, base_ts + 180]},
            requested_count=2, failed_batches=1, total_batches=2, now_utc=now,
        )
        self.assertEqual(rec["outcome"], "partial")
        self.assertEqual(rec["newerAcceptedCount"], 1)
        self.assertEqual(rec["fetchedAt"], "2026-12-29T06:00:00Z")


class ScheduledCatchupTests(unittest.TestCase):
    def test_window(self):
        cases = [(datetime(2026,12,29,3,29,tzinfo=timezone.utc),(False,False)), (datetime(2026,12,29,10,15,tzinfo=timezone.utc),(True,False)), (datetime(2026,12,29,10,16,tzinfo=timezone.utc),(True,True)), (datetime(2026,12,29,11,30,tzinfo=timezone.utc),(True,True)), (datetime(2026,12,29,11,31,tzinfo=timezone.utc),(False,False)), (datetime(2026,12,25,10,16,tzinfo=timezone.utc),(False,False)), (datetime(2026,12,20,10,16,tzinfo=timezone.utc),(False,False))]
        for dt, expected in cases:
            self.assertEqual(mod.scheduled_market_window_status(dt)[:2], expected)
        self.assertFalse(mod.is_nse_cash_open(datetime(2026,12,29,10,16,tzinfo=timezone.utc)))


class WorkflowWiringTests(unittest.TestCase):
    def test_catchup_wiring(self):
        from pathlib import Path
        y = (Path(__file__).resolve().parent.parent / '.github/workflows/live-quotes.yml').read_text(encoding='utf-8')
        self.assertIn('mod.scheduled_market_window_status(now_utc)', y)
        self.assertIn('str(catchup).lower()', y)
        self.assertIn('steps.gate.outputs.catchup', y)
        self.assertIn('--only-if-market-hours', y)


if __name__ == "__main__":
    unittest.main()
