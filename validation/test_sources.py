import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
import duckdb

spec = importlib.util.spec_from_file_location("published_sources", Path(__file__).with_name("sources.py"))
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class PublishedSourceTests(unittest.TestCase):
    def test_calendar_uses_only_checked_out_bhavcopy_index(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "bhav").mkdir()
            (root / "bhav" / "index.json").write_text(json.dumps({
                "dates": ["2026-01-01", "2026-01-02", "2026-01-05", "2026-01-06",
                          "2026-01-07", "2026-01-08", "2026-01-09", "2026-01-12",
                          "2026-01-13", "2026-01-14"]
            }))
            result = mod.calendar_from_mirror(root)
            self.assertEqual(len(result["2026"]), 10)

    def test_benchmark_reads_exact_dates_from_parquet(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "index.parquet"
            con = duckdb.connect()
            try:
                con.execute("CREATE TABLE idx(Date DATE, Open DOUBLE, Close DOUBLE)")
                con.execute("INSERT INTO idx VALUES ('2026-12-22', 100.0, 101.0), ('2026-12-23', 101.0, 102.0)")
                con.execute("COPY idx TO '" + str(path).replace("'", "''") + "' (FORMAT PARQUET)")
            finally:
                con.close()
            result = mod.index_series(["2026-12-22", "2026-12-24"], path)
            self.assertEqual(result, {"2026-12-22": [100.0, 101.0]})

    def test_source_module_contains_no_network_client(self):
        source = Path(__file__).with_name("sources.py").read_text(encoding="utf-8")
        self.assertNotIn("urllib.request", source)
        self.assertNotIn("requests.get", source)
        self.assertNotIn("nseindia.com/api", source)


if __name__ == "__main__":
    unittest.main()
