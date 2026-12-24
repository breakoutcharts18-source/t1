import csv
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("prepare_eod", Path(__file__).with_name("prepare_eod.py"))
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

class PickerBridgeTests(unittest.TestCase):
    def test_latest_official_eod_rows_and_previous_close_are_written(self):
        with tempfile.TemporaryDirectory() as tmp:
            rows = {
                "ABC": ["2026-12-24", 101.0, 105.0, 99.0, 104.0, 1200],
                "XYZ": ["2026-12-24", 50.0, 52.0, 49.0, 51.0, 900],
            }
            result = mod.write_picker_latest_csv(
                rows, {"ABC": 100.0, "XYZ": 49.0}, "2026-12-24", tmp,
                "https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_24122026.csv",
                "NSE official archive",
            )
            self.assertEqual(result["rows"], 2)
            with Path(result["path"]).open(newline="", encoding="utf-8") as fh:
                parsed = list(csv.DictReader(fh))
            self.assertEqual(parsed[0]["DATE1"], "24-DEC-2026")
            self.assertEqual(parsed[0]["PREV_CLOSE"], "100.0")
            self.assertEqual(parsed[0]["CLOSE_PRICE"], "104.0")
            self.assertEqual(parsed[0]["TTL_TRD_QNTY"], "1200")
            marker = json.loads((Path(tmp) / "meta" / "t1-latest-eod-provenance.json").read_text())
            self.assertTrue(marker["official_refresh"])
            self.assertEqual(marker["latest_session"], "2026-12-24")

    def test_picker_bridge_excludes_rows_without_prior_close(self):
        with tempfile.TemporaryDirectory() as tmp:
            rows = {"ABC": ["2026-12-24", 101, 105, 99, 104, 1200]}
            with self.assertRaisesRegex(ValueError, "insufficient prior-close coverage"):
                mod.write_picker_latest_csv(rows, {}, "2026-12-24", tmp, None, "mirror fallback")

if __name__ == "__main__":
    unittest.main()
