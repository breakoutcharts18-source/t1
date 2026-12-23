import csv
import io
import unittest
from prepare_eod import read_csv, reconcile_rows, _safe_official_archive_url

class PrepareEodTests(unittest.TestCase):
    def test_official_archive_url_allowlist(self):
        self.assertTrue(_safe_official_archive_url("https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_18122026.csv"))
        self.assertTrue(_safe_official_archive_url("https://archives.nseindia.com/products/content/sec_bhavdata_full_18122026.csv"))
        self.assertFalse(_safe_official_archive_url("https://evil.example/products/content/sec_bhavdata_full_18122026.csv"))
        self.assertFalse(_safe_official_archive_url("http://nsearchives.nseindia.com/products/content/sec_bhavdata_full_18122026.csv"))

    def test_parses_eq_and_ignores_other_series(self):
        out = io.StringIO()
        writer = csv.writer(out)
        writer.writerow(["SYMBOL","SERIES","DATE1","PREV_CLOSE","OPEN_PRICE","HIGH_PRICE","LOW_PRICE","LAST_PRICE","CLOSE_PRICE","AVG_PRICE","TTL_TRD_QNTY"])
        for i in range(1000):
            writer.writerow([f"TEST{i:04d}","EQ","18-DEC-2026","99","100","105","98","103","103","102","100000"])
        writer.writerow(["NOTEQ","BE","18-DEC-2026","99","100","105","98","103","103","102","100000"])
        result = read_csv(out.getvalue(), "2026-12-18")
        self.assertEqual(len(result), 1000)
        self.assertEqual(result["TEST0000"], ["2026-12-18",100.0,105.0,98.0,103.0,100000.0])

    def test_rejects_wrong_date(self):
        out = io.StringIO()
        writer = csv.writer(out)
        writer.writerow(["SYMBOL","SERIES","DATE1","PREV_CLOSE","OPEN_PRICE","HIGH_PRICE","LOW_PRICE","LAST_PRICE","CLOSE_PRICE","AVG_PRICE","TTL_TRD_QNTY"])
        for i in range(1000):
            writer.writerow([f"TEST{i:04d}","EQ","17-DEC-2026","99","100","105","98","103","103","102","100000"])
        with self.assertRaises(ValueError):
            read_csv(out.getvalue(), "2026-12-18")


    def test_official_mirror_parity_requires_exact_prices(self):
        official = {"ABC":["2026-12-18",100,105,99,103,1000],
                    "XYZ":["2026-12-18",50,52,49,51,2000]}
        mirror = {k:list(v) for k,v in official.items()}
        report = reconcile_rows(official, mirror)
        self.assertEqual(report["status"], "exact_match")
        self.assertEqual(report["symbols_compared"], 2)
        mirror["XYZ"][4] = 50
        with self.assertRaisesRegex(ValueError, "price mismatches"):
            reconcile_rows(official, mirror)

    def test_official_mirror_parity_requires_symbol_overlap(self):
        with self.assertRaisesRegex(ValueError, "overlap"):
            reconcile_rows({"A":["2026-12-18",1,1,1,1,1]},
                           {"B":["2026-12-18",1,1,1,1,1]})

if __name__ == "__main__":
    unittest.main()
