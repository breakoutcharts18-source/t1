import importlib.util
import math
import unittest
from pathlib import Path

spec=importlib.util.spec_from_file_location("adjust_eod",Path(__file__).with_name("adjust_eod.py"))
mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)

class AdjustEodTests(unittest.TestCase):
    def test_bonus_adjusts_only_pre_ex_date_and_preserves_raw(self):
        raw={"format":"breakouts-eod-v1","adjusted":False,"data":{"ABC":[
            ["2026-01-01",100,110,90,100,1000],["2026-01-02",50,55,45,50,2000]]}}
        ev=[{"symbol":"ABC","subject":"Bonus 1:1","exDate":"2026-01-02"}]
        out=mod.adjust(raw,ev)
        self.assertEqual(out["data"]["ABC"][0][4],50)
        self.assertEqual(out["data"]["ABC"][1][4],50)
        self.assertEqual(out["data"]["ABC"][0][5],2000)
        self.assertEqual(out["raw_data"],raw["data"])
        self.assertTrue(out["adjusted"])
    def test_split_and_consolidation(self):
        self.assertEqual(mod.classify({"symbol":"X","subject":"Face Value Split from Rs 10 to Rs 5","exDate":"2026-01-02"})["factor"],2)
        self.assertEqual(mod.classify({"symbol":"X","subject":"Consolidation From Re 1 To Rs 10","exDate":"2026-01-02"})["factor"],.1)
    def test_dividend_uses_previous_close(self):
        raw={"data":{"ABC":[["2026-01-01",100,100,100,100,10],["2026-01-02",98,98,98,98,20]]}}
        out=mod.adjust(raw,[{"symbol":"ABC","subject":"Dividend - Rs 2 Per Share","exDate":"2026-01-02"}])
        self.assertAlmostEqual(out["data"]["ABC"][0][4],98)
        self.assertEqual(out["data"]["ABC"][1][4],98)
        self.assertEqual(out["data"]["ABC"][0][5],10,"cash dividends must not alter historical share volume")
    def test_unparsed_rights_are_never_guessed(self):
        raw={"data":{"ABC":[["2026-01-01",100,100,100,100,10],["2026-01-02",50,50,50,50,20]]}}
        out=mod.adjust(raw,[{"symbol":"ABC","subject":"Rights 1:1 @ Premium Rs 10","exDate":"2026-01-02"}])
        self.assertEqual(out["data"]["ABC"][0][4],100)
        self.assertEqual(len(out["adjustment_provenance"]["unresolved_events"]),1)
    def test_future_events_do_not_adjust(self):
        raw={"data":{"ABC":[["2026-01-01",100,100,100,100,10]]}}
        out=mod.adjust(raw,[{"symbol":"ABC","subject":"Bonus 1:1","exDate":"2026-02-02"}])
        self.assertEqual(out["data"]["ABC"],raw["data"]["ABC"])
    def test_unknown_or_invalid_date_is_ignored(self):
        self.assertIsNone(mod.classify({"symbol":"ABC","subject":"Bonus 1:1","exDate":"bad"})["ex_date"])
    def test_unresolved_diagnostics_groups_reason_and_preserves_sample_evidence(self):
        rows = [
            {"kind":"complex_unadjusted","reason":"Terms require non-standard valuation; not guessed","symbol":"ABC","ex_date":"2026-01-02","subject":"Rights issue"},
            {"kind":"complex_unadjusted","reason":"Terms require non-standard valuation; not guessed","symbol":"XYZ","ex_date":"2026-01-03","subject":"Demerger"},
            {"kind":"dividend","reason":"Dividend amount cannot be converted to a valid theoretical ex-date factor","symbol":"PQR","ex_date":"2026-01-04","subject":"Dividend"},
        ]
        out = mod.unresolved_diagnostics(rows)
        counts = {row["reason"]: row["count"] for row in out["summary"]}
        self.assertEqual(counts, {
            "Terms require non-standard valuation; not guessed": 2,
            "Dividend amount cannot be converted to a valid theoretical ex-date factor": 1,
        })
        self.assertEqual(out["samples"][0]["symbol"], "ABC")
        self.assertEqual(out["samples"][0]["subject"], "Rights issue")
    def test_nse_dd_mon_yyyy_ex_date(self):
        self.assertEqual(mod.parse_date("18-Dec-2026"), "2026-12-18")
        c = mod.classify({"symbol":"CHOICEIN","subject":"Bonus 1:1","exDate":"18-Dec-2026","faceVal":"10"})
        self.assertEqual(c["ex_date"], "2026-12-18")
        self.assertEqual(c["kind"], "bonus")
        self.assertEqual(c["factor"], 2.0)

if __name__=="__main__": unittest.main()
