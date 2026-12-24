import csv
import io
import unittest
import prepare_eod
from prepare_eod import read_csv

class PrepareEodTests(unittest.TestCase):
    def test_eod_preparation_has_no_exchange_http_fetcher(self):
        self.assertFalse(hasattr(prepare_eod, "fetch_official"))
        self.assertNotIn("urllib.request", prepare_eod.__doc__ or "")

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



if __name__ == "__main__":
    unittest.main()
