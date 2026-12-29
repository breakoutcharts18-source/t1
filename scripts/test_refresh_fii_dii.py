import datetime as dt
import json
import io
import tempfile
import unittest
from unittest.mock import patch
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

    def history_records(self):
        return [
            {"date":"2024-01-01","institution":"FII","net_buy_cr":-855.8,"buy_value_cr":1311.29,"sell_value_cr":2167.09},
            {"date":"2024-01-01","institution":"DII","net_buy_cr":410.46,"buy_value_cr":7004.39,"sell_value_cr":6593.93},
            {"date":"2024-01-02","institution":"FII","net_buy_cr":100.0,"buy_value_cr":None,"sell_value_cr":None},
            {"date":"2024-01-02","institution":"DII","net_buy_cr":200.0,"buy_value_cr":"","sell_value_cr":""},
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

    def test_huggingface_rows_url_allowlist(self):
        self.assertTrue(M._safe_hf_rows_url(M.HF_ROWS_API + "?dataset=x"))
        self.assertFalse(M._safe_hf_rows_url("https://evil.example/rows"))
        self.assertFalse(M._safe_hf_rows_url("http://datasets-server.huggingface.co/rows"))
        self.assertFalse(M._safe_hf_rows_url("https://datasets-server.huggingface.co/rows#fragment"))

    def test_fetch_huggingface_rows_api_unwraps_dataset_rows(self):
        payload={"num_rows_total":2,"rows":[
            {"row":{"date":"2024-01-01","institution":"FII","net_buy_cr":-1,"buy_value_cr":2,"sell_value_cr":3}},
            {"row":{"date":"2024-01-01","institution":"DII","net_buy_cr":4,"buy_value_cr":5,"sell_value_cr":1}},
        ]}
        response=io.BytesIO(json.dumps(payload).encode("utf-8")); response.geturl=lambda: M.HF_ROWS_API
        captured={}
        class FakeOpener:
            def open(self, req, timeout=None):
                captured["req"]=req
                return response
        def fake_build_opener(handler):
            with self.assertRaises(ValueError):
                handler.redirect_request(None,None,302,"Found",{},"https://evil.example/rows")
            return FakeOpener()
        with patch("refresh_fii_dii.urllib.request.build_opener",side_effect=fake_build_opener):
            rows=M.fetch_hf_history()
        self.assertEqual(len(rows),2)
        self.assertEqual(rows[0]["institution"],"FII")
        self.assertIn("datasets-server.huggingface.co/rows",captured["req"].full_url)

    def test_fetch_huggingface_rows_api_paginates_short_pages(self):
        first={"num_rows_total":3,"rows":[
            {"row":{"date":"2024-01-01","institution":"FII","net_buy_cr":-1}},
            {"row":{"date":"2024-01-01","institution":"DII","net_buy_cr":1}},
        ]}
        second={"num_rows_total":3,"rows":[
            {"row":{"date":"2024-01-02","institution":"FII","net_buy_cr":-2}},
        ]}
        responses=iter([io.BytesIO(json.dumps(first).encode()),io.BytesIO(json.dumps(second).encode())])
        calls=0
        class FakeOpener:
            def open(self, req, timeout=None):
                nonlocal calls
                calls+=1
                response=next(responses)
                response.geturl=lambda: M.HF_ROWS_API
                return response
        with patch("refresh_fii_dii.urllib.request.build_opener",return_value=FakeOpener()):
            rows=M.fetch_hf_history()
        self.assertEqual(len(rows),3)
        self.assertEqual(calls,2)

    def test_parse_historical_mirror_and_preserve_missing_gross_as_null(self):
        rows=M.parse_history_rows(self.history_records())
        self.assertEqual(len(rows),2)
        self.assertIsNone(rows[1]["fii_buy_cr"])
        self.assertIsNone(rows[1]["dii_sell_cr"])
        self.assertEqual(rows[0]["source"],"NSE figures via tietiy.in historical mirror (CC BY 4.0)")

    def test_merges_history_and_direct_session_without_duplicates(self):
        old={"rows":[{"date":"2026-12-21","fii_buy_cr":1,"fii_sell_cr":2,"fii_net_cr":-1,
            "dii_buy_cr":3,"dii_sell_cr":2,"dii_net_cr":1,"source":"old"}]}
        history=M.parse_history_rows(self.history_records())
        current=M.parse_activity(self.records())
        result=M.merge_history(old,current,"2026-12-23T00:00:00+00:00",history)
        self.assertEqual(result["count"],4)
        self.assertEqual(result["latest_date"],"2026-12-22")
        self.assertEqual(result["rows"][0]["source"],"NSE direct via nselib")
        self.assertEqual(result["history_backfill"]["license"],"CC BY 4.0")

    def test_historical_mirror_does_not_override_direct_existing_rows(self):
        old={"rows":[{"date":"2024-01-01","fii_buy_cr":1,"fii_sell_cr":2,"fii_net_cr":-1,
            "dii_buy_cr":3,"dii_sell_cr":2,"dii_net_cr":1,"source":"NSE direct"}]}
        history=M.parse_history_rows(self.history_records())
        result=M.merge_history(old,None,"2026-12-23T00:00:00+00:00",history)
        row=next(x for x in result["rows"] if x["date"]=="2024-01-01")
        self.assertEqual(row["source"],"NSE direct")

    def test_refresh_marks_failure_stale_and_keeps_history(self):
        previous=M.merge_history(None,M.parse_activity(self.records()),"2026-12-22T00:00:00+00:00")
        (self.out/"fii-dii-activity.json").write_text(json.dumps(previous))
        result=M.refresh(self.out,fetcher=lambda: (_ for _ in ()).throw(TimeoutError()),now=self.now)
        self.assertEqual(result["status"],"stale")
        self.assertEqual(result["count"],1)
        self.assertEqual(result["latest_date"],"2026-12-22")

    def test_refresh_backfills_history_when_current_fetch_succeeds(self):
        result=M.refresh(self.out,fetcher=self.records,history_fetcher=self.history_records,now=self.now)
        self.assertEqual(result["status"],"available")
        self.assertEqual(result["count"],3)
        self.assertEqual(result["history_backfill_status"],"available")
        self.assertTrue((self.out/"fii-dii-activity.json").exists())

if __name__=="__main__":
    unittest.main()
