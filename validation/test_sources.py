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
            year = __import__("datetime").date.today().year
            dates = [f"{year}-01-{day:02d}" for day in range(1, 11)]
            (root / "bhav" / "index.json").write_text(json.dumps({"dates": dates}))
            result = mod.calendar_from_mirror(root)
            self.assertEqual(len(result[str(year)]), 10)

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
        prepare = Path("scripts/prepare_eod.py").read_text(encoding="utf-8")
        adjust = Path("scripts/adjust_eod.py").read_text(encoding="utf-8")
        self.assertNotIn("urllib.request", prepare)
        self.assertNotIn("nseindia.com/api", prepare)
        self.assertNotIn("urllib.request", adjust)
        self.assertNotIn("nseindia.com/api", adjust)
        health = Path("scripts/nse_health.py").read_text(encoding="utf-8")
        prices = Path("validation/prices.cjs").read_text(encoding="utf-8")
        self.assertNotIn("requests.get", health)
        self.assertNotIn("nseindia.com", health)
        self.assertNotIn("curl", prices)
        self.assertNotIn("nsearchives", prices)
        self.assertIn("execFileSync('python3'", prices)
        self.assertIn("scripts/export_adjusted_eod.py", prices)
        self.assertNotIn("https://", prices)
        self.assertIn("function sourceBehind(meta,through)", prices)
        self.assertNotIn("assert.equal(meta.latest,through", prices)
        self.assertIn("sourceGaps", prices)
        adjusted_export = Path("scripts/export_adjusted_eod.py").read_text(encoding="utf-8")
        self.assertIn("regexp_extract(filename", adjusted_export)
        self.assertIn("AS symbol", adjusted_export)
        self.assertIn("data/NSE", adjusted_export)
        self.assertIn("rawPriceSeriesPublished", adjusted_export)
        self.assertIn("minimum_files", adjusted_export)
        self.assertIn("2026-02-01", adjusted_export)
        self.assertIn("2025-02-01", adjusted_export)
        self.assertIn("sourceGaps", adjusted_export)
        build = Path("validation/build.cjs").read_text(encoding="utf-8")
        self.assertIn("path.join(adjustedRepo,'data','INDICES','NIFTY_500.parquet')", build)
        self.assertIn("...extra", build)
        self.assertIn("sourceTransition", build)
        self.assertIn("github_published_adjusted_prices", build)
        self.assertIn("if(view.ranked<300)", build)
        self.assertIn("INSUFFICIENT_RANKING_COVERAGE", build)
        self.assertIn("rankingCoveragePct", build)
        performance = Path("validation/performance.cjs").read_text(encoding="utf-8")
        self.assertIn("pool.length>=300", performance)
        replay = Path("validation/build_performance.cjs").read_text(encoding="utf-8")
        self.assertIn("data.minRanked>=300", replay)
        workflow = Path(".github/workflows/nse-pages.yml").read_text(encoding="utf-8")
        self.assertNotIn("refresh_fii_dii.py", workflow)
        self.assertNotIn("refresh_deals.py", workflow)
        self.assertNotIn("refresh_nse_listing_dates.py", workflow)
        self.assertNotIn("refresh_nse_security_master.py", workflow)
        self.assertIn("Checkout published Stock Screener India company reference", workflow)
        self.assertIn("git -C _sources/stock-screener rev-parse HEAD", workflow)
        self.assertNotIn("raw.githubusercontent.com/xang1234/stock-screener/main/data/india-deep.csv", workflow)
        self.assertIn("data/NSE", workflow)
        historical_workflow = Path(".github/workflows/validate-radar.yml").read_text(encoding="utf-8")
        self.assertIn("data/NSE", historical_workflow)
        performance = Path("validation/build_performance.cjs").read_text(encoding="utf-8")
        self.assertIn("_sources/nifty500-benchmark", performance)
        self.assertIn("rev-parse", performance)
        self.assertIn("rawSeriesPublished:false", performance)


if __name__ == "__main__":
    unittest.main()
