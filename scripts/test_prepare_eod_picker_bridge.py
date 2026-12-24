import csv
import importlib.util
import json
import tempfile
import unittest
import sys
from pathlib import Path

spec = importlib.util.spec_from_file_location("prepare_eod", Path(__file__).with_name("prepare_eod.py"))
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

class PickerBridgeTests(unittest.TestCase):
    def test_cli_accepts_optional_picker_market_directory(self):
        source = Path(__file__).with_name("prepare_eod.py").read_text(encoding="utf-8")
        self.assertIn("if len(sys.argv) not in (3, 4):", source)
    def test_latest_published_mirror_rows_and_previous_close_are_written(self):
        with tempfile.TemporaryDirectory() as tmp:
            rows = {
                "ABC": ["2026-12-24", 101.0, 105.0, 99.0, 104.0, 1200, 100.25],
                "XYZ": ["2026-12-24", 50.0, 52.0, 49.0, 51.0, 900],
            }
            for index in range(998):
                symbol = f"S{index:04d}"
                rows[symbol] = ["2026-12-24", 10.0, 11.0, 9.0, 10.5, 1000]
            previous = {symbol: (100.0 if symbol == "ABC" else 49.0 if symbol == "XYZ" else 9.5) for symbol in rows}
            result = mod.write_picker_latest_csv(
                rows, previous, "2026-12-24", tmp,
                None,
                "SandeepMandhan/ekdost-nse-data published GitHub mirror",
            )
            self.assertEqual(result["rows"], 1000)
            with Path(result["path"]).open(newline="", encoding="utf-8") as fh:
                parsed = list(csv.DictReader(fh))
            self.assertEqual(parsed[0]["DATE1"], "24-DEC-2026")
            self.assertEqual(parsed[0]["PREV_CLOSE"], "100.25", "Official PREV_CLOSE must take precedence over derived prior-session close")
            self.assertEqual(parsed[0]["CLOSE_PRICE"], "104.0")
            self.assertEqual(parsed[0]["TTL_TRD_QNTY"], "1200")
            self.assertNotIn("DELIV_PER", parsed[0], "Official bhavcopy bridge must not claim unavailable delivery data")
            marker = json.loads((Path(tmp) / "meta" / "t1-latest-eod-provenance.json").read_text())
            self.assertFalse(marker["official_refresh"])
            self.assertEqual(marker["latest_session"], "2026-12-24")
            self.assertIn("published GitHub mirror", marker["source"])

    def test_picker_bridge_excludes_rows_without_prior_close(self):
        with tempfile.TemporaryDirectory() as tmp:
            rows = {"ABC": ["2026-12-24", 101, 105, 99, 104, 1200]}
            with self.assertRaisesRegex(ValueError, "insufficient prior-close coverage"):
                mod.write_picker_latest_csv(rows, {}, "2026-12-24", tmp, None, "published GitHub mirror")

if __name__ == "__main__":
    unittest.main()
