import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import export_benchmark as EB


class ExportBenchmarkTests(unittest.TestCase):
    def test_summarize_without_volume(self):
        bars = [[f"2026-01-{i+1:02d}", 100.0 + i] for i in range(60)]
        # Make valid ISO dates across two months
        bars = []
        import datetime as dt
        d = dt.date(2025, 1, 1)
        for i in range(260):
            bars.append([d.isoformat(), 1000.0 + i * 2.0])
            d += dt.timedelta(days=1)
        s = EB.summarize_bars(bars)
        self.assertEqual(s["last"], 1518.0)
        self.assertIsNotNone(s["sma50"])
        self.assertIsNotNone(s["sma200"])
        self.assertGreater(s["vsSma200Pct"], 0)
        self.assertEqual(s["off52whPct"], 0.0)
        self.assertIsNone(s["distDays25"])

    def test_summarize_with_distribution_days(self):
        import datetime as dt
        bars = []
        d = dt.date(2026, 1, 1)
        px = 1000.0
        for i in range(35):
            if i in (20, 25, 30):
                px *= 0.99
                vol = 2000
            else:
                px *= 1.002
                vol = 1000
            bars.append([d.isoformat(), round(px, 2), vol])
            d += dt.timedelta(days=1)
        s = EB.summarize_bars(bars)
        self.assertEqual(s["distDays25"], 3)

    def test_summarize_flat_volume_withheld(self):
        import datetime as dt
        bars = []
        d = dt.date(2026, 1, 1)
        for i in range(35):
            bars.append([d.isoformat(), 20000.0 - i * 10.0, 1000])
            d += dt.timedelta(days=1)
        s = EB.summarize_bars(bars)
        self.assertIsNone(s["distDays25"])

    def test_export_from_parquet_if_duckdb_available(self):
        try:
            import duckdb
        except ImportError:
            self.skipTest("duckdb not installed")
        with tempfile.TemporaryDirectory() as td:
            pq = Path(td) / "NIFTY_500.parquet"
            out = Path(td) / "nifty500.json"
            con = duckdb.connect(":memory:")
            con.execute(
                "COPY (SELECT DATE '2026-01-01' + CAST(range AS INTEGER) AS Date, "
                "20000.0 + range * 10.0 AS Close, 100000 + range AS Volume "
                "FROM range(0, 80)) TO '" + str(pq).replace("'", "''") + "' (FORMAT PARQUET)"
            )
            con.close()
            payload = EB.export_benchmark(pq, out, max_bars=60)
            self.assertEqual(payload["schema"], "t1-benchmark-v1")
            self.assertEqual(payload["count"], 60)
            self.assertTrue(payload["hasVolume"])
            self.assertEqual(payload["summary"]["distDays25"], 0)
            loaded = json.loads(out.read_text(encoding="utf-8"))
            self.assertEqual(len(loaded["bars"]), 60)
            self.assertEqual(len(loaded["bars"][0]), 2)


if __name__ == "__main__":
    unittest.main()
