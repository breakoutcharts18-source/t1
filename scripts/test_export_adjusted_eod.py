import datetime as dt
import importlib.util
import tempfile
import unittest
from pathlib import Path

import duckdb

spec = importlib.util.spec_from_file_location(
    "export_adjusted_eod", Path(__file__).with_name("export_adjusted_eod.py")
)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class AdjustedEodExportTests(unittest.TestCase):
    def test_exports_adjusted_prices_from_checked_out_parquet(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            nse = root / "data" / "NSE"
            indices = root / "data" / "INDICES"
            nse.mkdir(parents=True)
            indices.mkdir(parents=True)
            (root / "LICENSE").write_text(
                "Non-Commercial Research and Personal Use License\n", encoding="utf-8"
            )

            start = dt.date(2025, 1, 1)
            days = [start + dt.timedelta(days=i) for i in range(405)]
            con = duckdb.connect()
            try:
                con.execute("CREATE TABLE idx(Date DATE, Open DOUBLE, Close DOUBLE)")
                con.executemany(
                    "INSERT INTO idx VALUES (?, ?, ?)",
                    [(day, 100.0, 101.0) for day in days],
                )
                con.execute(
                    "COPY idx TO '" + str(indices / "NIFTY_500.parquet").replace("'", "''") +
                    "' (FORMAT PARQUET)"
                )

                con.execute('CREATE TABLE stock(Date DATE, Open DOUBLE, High DOUBLE, Low DOUBLE, Close DOUBLE, "Adj Close" DOUBLE, Volume DOUBLE, "Stock Splits" VARCHAR)')
                con.executemany(
                    "INSERT INTO stock VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    [(day, 10.0, 11.0, 9.0, 10.0, 10.0, 1000.0, "0") for day in days],
                )
                con.execute(
                    "COPY stock TO '" + str(nse / "ABC_NS.parquet").replace("'", "''") +
                    "' (FORMAT PARQUET)"
                )
            finally:
                con.close()

            output = root / "adjusted.csv"
            meta_path = root / "adjusted-meta.json"
            requested = days[-1] + dt.timedelta(days=1)
            meta = module.export(
                root, None, requested.isoformat(), 405, output, meta_path, minimum_files=1
            )

            self.assertEqual(meta["latest"], days[-1].isoformat())
            self.assertEqual(meta["requestedThrough"], requested.isoformat())
            self.assertTrue(meta["sourceLag"])
            self.assertTrue(any(gap.get("requestedThrough") == requested.isoformat() for gap in meta["sourceGaps"]))
            self.assertEqual(meta["sessions"], 405)
            self.assertEqual(meta["symbols"], 1)
            self.assertEqual(meta["rows"], 405)
            self.assertFalse(meta["rawPriceSeriesPublished"])
            lines = output.read_text(encoding="utf-8").splitlines()
            self.assertEqual(len(lines), 406)
            self.assertTrue(lines[1].startswith("ABC,"))
            self.assertTrue(meta_path.is_file())

    def test_split_ratio_and_numeric_validation(self):
        self.assertEqual(module.split_ratio("2:1"), 2.0)
        self.assertIsNone(module.split_ratio("0"))
        self.assertEqual(module.number("10.5"), 10.5)
        self.assertIsNone(module.number("NaN"))


if __name__ == "__main__":
    unittest.main()
