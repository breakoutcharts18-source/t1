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


class BenchmarkBridgeTests(unittest.TestCase):
    def setUp(self):
        import datetime as dt
        import benchmark_fallback as bridge
        self.bridge = bridge
        self.target = "2026-12-28"
        self.after = dt.datetime.fromisoformat("2026-12-28T12:00:00+00:00")
        self.bars = [["2026-12-22", 100, 1000], ["2026-12-23", 101, 1100], ["2026-12-24", 102, 1200]]
        self.session = {"date": self.target, "indices": {k: 103 for k in bridge.CHECKS}}

    def pack(self, close, volume):
        import gzip
        rows = "".join(f"{k},99,105,98,{close},{volume}\n" for k in self.bridge.CHECKS)
        return gzip.compress(("name,open,high,low,close,volume\n" + rows).encode())

    def fetch(self, repo, path):
        if repo == self.bridge.INDEX_ARCHIVE:
            self.assertEqual(path, "data/indices/2026/20261228.csv.gz")
            return "1" * 40, self.pack(103, 130010)
        self.assertEqual(path, "data/sessions/2026-12-28.json")
        return "2" * 40, json.dumps(self.session).encode()

    def read(self, repo, rev, path):
        if repo == self.bridge.SESSION_ARCHIVE:
            self.assertEqual(rev, "2" * 40)
            self.assertEqual(path, "data/sessions/2026-12-24.json")
            return json.dumps({"date": "2026-12-24", "indices": {"Nifty 50": 102, "Nifty 500": 102}}).encode()
        self.assertEqual(rev, "1" * 40)
        i = ["22", "23", "24"].index(path[-9:-7])
        return self.pack(100 + i, 100000 + i * 10000)

    def apply_bridge(self):
        return self.bridge.supplement(self.bars, self.target, self.after, self.fetch, self.read)

    def test_joins_without_overwriting_and_skips_before_close(self):
        bars, proof = self.apply_bridge()
        self.assertEqual(bars[:-1], self.bars)
        self.assertEqual(bars[-1], [self.target, 103, 1300])
        self.assertEqual(proof["indices"], [
            {"name": "Nifty 50", "close": 103, "previous": 102},
            {"name": "Nifty 500", "close": 103, "previous": 102}])
        self.assertEqual(proof["matched_indices"], 5)
        self.assertEqual(proof["overlap_sessions"], 3)
        for data, now in [(bars, self.after), (self.bars, self.after.replace(hour=8)),
                          (self.bars, self.after.replace(day=29))]:
            self.assertEqual(self.bridge.supplement(data, self.target, now, lambda *_: self.fail("unexpected download")), (data, None))

    def test_wrong_prior_index_date_only_omits_the_ticker(self):
        read = self.read
        self.read = lambda r, rev, path: (b'{"date":"2026-12-23","indices":{}}' if r == self.bridge.SESSION_ARCHIVE
                                          else read(r, rev, path))
        bars, proof = self.apply_bridge()
        self.assertEqual(bars[-1][0], self.target)
        self.assertNotIn("indices", proof)

    def test_wrong_index_close_or_session(self):
        self.session["date"] = "2026-12-24"
        with self.assertRaises(ValueError):
            self.apply_bridge()
        self.session["date"] = self.target
        self.session["indices"]["Nifty 500"] += 1
        with self.assertRaises(ValueError):
            self.apply_bridge()

    def test_bad_volume_or_close_in_overlap(self):
        self.bars[1][2] *= 100
        with self.assertRaises(ValueError):
            self.apply_bridge()
        self.bars[1][2] = 1100
        self.bars[0][1] -= 0.05
        with self.assertRaises(ValueError):
            self.apply_bridge()
        self.assertEqual(len(self.bars), 3)

    def test_reject_missing_or_corrupt_archive(self):
        with self.assertRaises((ValueError, OSError)):
            self.bridge.parse_indices(self.pack(100, 100000)[:-4])
        with self.assertRaises(ValueError):
            self.bridge.parse_indices(self.pack(100, 0))


if __name__ == "__main__":
    unittest.main()
