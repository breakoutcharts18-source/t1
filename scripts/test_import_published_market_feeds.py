import csv
import json
import tempfile
import unittest
from pathlib import Path
import importlib.util

spec = importlib.util.spec_from_file_location("published_feeds", Path(__file__).with_name("import_published_market_feeds.py"))
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class PublishedMarketFeedTests(unittest.TestCase):
    def test_fii_dii_pairs_are_validated_and_merged(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "fiidii.csv"
            p.write_text(
                "date,who,buy,sell,net\n"
                "2026-12-23,FII / FPI,100,90,10\n"
                "2026-12-23,DII,80,70,10\n"
                "2026-12-22,FII / FPI,50,60,-10\n"
                "2026-12-22,DII,90,80,10\n",
                encoding="utf-8",
            )
            rows = mod.read_fii(p, "a" * 40)
            self.assertEqual(len(rows), 2)
            self.assertEqual(rows[-1]["fii_net_cr"], 10)
            old = {"rows": [{"date": "2026-12-21", "fii_net_cr": 1, "dii_net_cr": 2}], "source_provenance": {"repository": mod.SOURCE_REPO}}
            result = mod.merge_fii(old, rows, "2026-12-24T00:00:00+00:00", "a" * 40)
            self.assertEqual(result["count"], 3)
            self.assertEqual(result["source_provenance"]["commit"], "a" * 40)
            foreign = {"rows": [{"date": "2026-12-20", "fii_net_cr": 9, "dii_net_cr": 9}], "source_provenance": {"repository": "untrusted/legacy"}}
            clean = mod.merge_fii(foreign, rows, "2026-12-24T00:00:00+00:00", "a" * 40)
            self.assertEqual(clean["count"], 3, "Previously published history should be retained for continuity")
            self.assertEqual(clean["source_provenance"]["legacy_history_rows"], 1)
            self.assertEqual(clean["source_provenance"]["legacy_history_latest_date"], "2026-12-20")
            self.assertEqual(clean["status"], "partial")

    def test_deals_are_normalized_and_bse_gap_is_disclosed(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "deals.csv").write_text(
                "date,kind,symbol,client,side,qty,price\n"
                "2026-12-23,Bulk,ABC,Fund A,BUY,1000,25.5\n"
                "2026-12-23,Block,XYZ,Fund B,SELL,2000,50\n",
                encoding="utf-8",
            )
            (root / "coverage.json").write_text(json.dumps({"Bulk:2026-11": "2026-12-24"}))
            result = mod.read_deals(root / "deals.csv", root / "coverage.json", "b" * 40)
            self.assertEqual(result["count"], 2)
            self.assertEqual(result["sources"]["NSE"]["status"], "published_github_mirror")
            self.assertEqual(result["sources"]["BSE"]["status"], "not_in_source")
            self.assertEqual(result["rows"][0]["valueCr"], 0.00255)

    def test_bad_commit_and_conflicting_fii_rows_fail_closed(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "fiidii.csv"
            p.write_text(
                "date,who,buy,sell,net\n"
                "2026-12-23,FII/FPI,100,90,10\n"
                "2026-12-23,FII/FPI,101,90,11\n"
                "2026-12-23,DII,80,70,10\n",
                encoding="utf-8",
            )
            with self.assertRaisesRegex(ValueError, "Conflicting"):
                mod.read_fii(p, "a" * 40)
            with self.assertRaisesRegex(ValueError, "Pinned source commit"):
                mod.main(["import_published_market_feeds.py", tmp, tmp, "bad"])


if __name__ == "__main__":
    unittest.main()
