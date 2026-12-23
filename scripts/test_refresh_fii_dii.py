import datetime as dt
import tempfile
import unittest
from pathlib import Path
import refresh_fii_dii as M

class DailyFiiDiiTests(unittest.TestCase):
    def setUp(self):
        self.now=dt.datetime(2026,12,23,12,tzinfo=M.IST)
        self.tmp=tempfile.TemporaryDirectory()
        self.out=Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def records(self):
        return [
            {"buyValue":"12000.5","sellValue":"13000.0","netValue":"-999.5","category":"FII/FPI","date":"22-Dec-2026"},
            {"buyValue":"11000","sellValue":"9000","netValue":"2000","category":"DII","date":"22-Dec-2026"},
        ]

    def test_parse_and_normalize(self):
        row=M.parse_activity(self.records())
        self.assertEqual(row["date"],"2026-12-22")
        self.assertEqual(row["fii_net_cr"],-999.5)
        self.assertEqual(row["dii_net_cr"],2000.0)

    def test_rejects_missing_or_mismatched_categories(self):
        with self.assertRaises(ValueError): M.parse_activity(self.records()[:1])
        rows=self.records(); rows[1]["date"]="21-Dec-2026"
        with self.assertRaises(ValueError): M.parse_activity(rows)

    def test_merges_history_by_session_without_duplicates(self):
        old={"rows":[{"date":"2026-12-21","fii_buy_cr":1,"fii_sell_cr":2,"fii_net_cr":-1,
            "dii_buy_cr":3,"dii_sell_cr":2,"dii_net_cr":1,"source":"old"}]}
        result=M.merge_history(old,M.parse_activity(self.records()),"2026-12-23T00:00:00+00:00")
        self.assertEqual(result["count"],2)
        self.assertEqual(result["latest_date"],"2026-12-22")

    def test_refresh_marks_failure_stale_and_keeps_history(self):
        previous=M.merge_history(None,M.parse_activity(self.records()),"2026-12-22T00:00:00+00:00")
        (self.out/"fii-dii-activity.json").write_text(__import__("json").dumps(previous))
        result=M.refresh(self.out,fetcher=lambda: (_ for _ in ()).throw(TimeoutError()),
            now=self.now)
        self.assertEqual(result["status"],"stale")
        self.assertEqual(result["count"],1)
        self.assertEqual(result["latest_date"],"2026-12-22")

if __name__=="__main__":
    unittest.main()
