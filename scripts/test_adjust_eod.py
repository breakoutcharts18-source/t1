import importlib.util
import math
import tempfile
import unittest
from pathlib import Path

spec=importlib.util.spec_from_file_location("adjust_eod",Path(__file__).with_name("adjust_eod.py"))
mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)

class AdjustEodTests(unittest.TestCase):
    def test_published_github_actions_require_commit_and_disclose_scope(self):
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", newline="", delete=False) as handle:
            handle.write("symbol,exdate,subject,series\nABC,2026-01-02,Bonus 1:1,EQ\nXYZ,2026-01-03,Dividend Rs 2 Per Share,EQ\nBAD,2026-01-04,Bonus 1:1,SM\n")
            path = handle.name
        try:
            with self.assertRaisesRegex(ValueError, "pinned GitHub source commit"):
                mod.load_published_actions(path, "not-a-commit")
            records, info = mod.load_published_actions(path, "a" * 40)
            self.assertEqual(len(records), 2)
            self.assertEqual(info["source"], "EkDost NSE GitHub mirror")
            self.assertEqual(info["source_commit"], "a" * 40)
            self.assertFalse(info["coverage"]["complete"])
            self.assertIn("bonus", info["coverage"]["scope"])
            self.assertIn("cash_dividend", info["coverage"]["excluded_types"])
            raw = {"data": {"ABC": [["2026-01-01", 100, 100, 100, 100, 10], ["2026-01-02", 50, 50, 50, 50, 20]]}}
            out = mod.adjust(raw, records[:1], info)
            self.assertEqual(out["adjustment_provenance"]["source_commit"], "a" * 40)
            self.assertFalse(out["adjustment_provenance"]["source_coverage"]["complete"])
            self.assertEqual(out["data"]["ABC"][0][4], 50)
        finally:
            Path(path).unlink(missing_ok=True)
    def test_unrecognized_event_is_reported_not_silently_dropped(self):
        raw={"data":{"ABC":[["2026-01-01",100,100,100,100,10],["2026-01-03",100,100,100,100,10]]}}
        out=mod.adjust(raw,[{"symbol":"ABC","subject":"Corporate action with unknown terms","exDate":"2026-01-02"}])
        self.assertFalse(out["adjusted"])
        self.assertEqual(out["adjustment_status"],"raw_unadjusted")
        self.assertEqual(len(out["adjustment_provenance"]["unresolved_events"]),1)
        self.assertIn("No validated adjustment pattern",out["adjustment_provenance"]["unresolved_events"][0]["reason"])

    def test_conflicting_duplicate_action_factors_are_unresolved(self):
        raw={"data":{"ABC":[["2026-01-01",100,100,100,100,10],["2026-01-03",100,100,100,100,10]]}}
        events=[
            {"symbol":"ABC","subject":"Dividend 5%","exDate":"2026-01-02","faceVal":"10"},
            {"symbol":"ABC","subject":"Dividend 5%","exDate":"2026-01-02","faceVal":"20"},
        ]
        # Same source event with inconsistent parsed dividend amounts is not applied.
        out=mod.adjust(raw,events)
        self.assertFalse(out["adjusted"])
        self.assertEqual(out["adjustment_provenance"]["duplicate_conflicts"],1)
        self.assertIn("disagree",out["adjustment_provenance"]["unresolved_events"][0]["reason"])
        self.assertEqual(out["adjustment_provenance"]["unresolved_events"][0]["conflict_with"]["factor"],0.5)

    def test_duplicate_action_is_applied_only_once(self):
        raw={"data":{"ABC":[["2026-01-01",100,100,100,100,10],["2026-01-02",50,50,50,50,20]]}}
        event={"symbol":"ABC","subject":"Bonus 1:1","exDate":"2026-01-02"}
        out=mod.adjust(raw,[event,event])
        self.assertEqual(out["data"]["ABC"][0][4],50)
        self.assertEqual(out["adjustment_provenance"]["events_unique"],1)
        self.assertEqual(out["adjustment_provenance"]["events_applied"],1)

    def test_ambiguous_split_ratio_is_not_guessed(self):
        self.assertEqual(mod.classify({"symbol":"ABC","subject":"Stock Split 1:10","exDate":"2026-01-02"})["kind"],"unadjusted")
        self.assertEqual(mod.classify({"symbol":"ABC","subject":"Sub-division 1:10","exDate":"2026-01-02"})["kind"],"split")

    def test_already_adjusted_input_is_rejected(self):
        raw={"adjusted":True,"data":{"ABC":[["2026-01-01",100,100,100,100,10]]}}
        with self.assertRaisesRegex(ValueError,"already adjusted"):
            mod.adjust(raw,[])

    def test_future_conflicting_duplicates_are_not_unresolved(self):
        raw={"data":{"ABC":[["2026-01-01",100,100,100,100,10]]}}
        events=[
            {"symbol":"ABC","subject":"Dividend 5%","exDate":"2026-01-02","faceVal":"10"},
            {"symbol":"ABC","subject":"Dividend 5%","exDate":"2026-01-02","faceVal":"20"},
        ]
        out=mod.adjust(raw,events)
        self.assertFalse(out["adjusted"])
        self.assertEqual(out["adjustment_status"],"no_applicable_actions")
        self.assertEqual(out["adjustment_provenance"]["unresolved_events"],[])

    def test_unmatched_symbol_is_reported(self):
        raw={"data":{"ABC":[["2026-01-01",100,100,100,100,10],["2026-01-03",100,100,100,100,10]]}}
        out=mod.adjust(raw,[{"symbol":"XYZ","subject":"Bonus 1:1","exDate":"2026-01-02"}])
        self.assertEqual(len(out["adjustment_provenance"]["unresolved_events"]),1)
        self.assertIn("not present",out["adjustment_provenance"]["unresolved_events"][0]["reason"])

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
    def test_empty_action_window_is_complete_no_applicable_actions(self):
        raw={"data":{"ABC":[["2026-01-01",100,100,100,100,10]]}}
        out=mod.adjust(raw,[])
        self.assertFalse(out["adjusted"])
        self.assertTrue(out["adjustment_complete"])
        self.assertEqual(out["adjustment_status"],"no_applicable_actions")
        self.assertEqual(out["data"],out["raw_data"])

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

    def test_multi_component_and_typo_cash_dividends(self):
        cases = [
            ("TCS", "Interim Dividend Rs 11 Per Share/ Special Dividend Rs 46 Per Share", 57.0),
            ("HONDAPOWER", "Intereim Dividend - Rs 3.50 Per Share", 3.5),
            ("BAJAJHLDNG", "Dividend - Rs 80 Per Share & Special Dividend Rs 50 Per Share", 130.0),
            ("ABBOTINDIA", "Dividend - Rs 525 Per Share & Special Dividend Rs 131 Per Share", 656.0),
            ("DLINKINDIA", "Dividend - Rs 20 Per Share/Special Dividend - Rs 7.50", 27.5),
            ("LINDEINDIA", "Dividend - Rs 4 Per Share/Special Dividend - 8 Per Share", 12.0),
            ("FINPIPE", "Dividend - Rs 2 Per Share & Special Dividend Re 0.75 Per Share", 2.75),
        ]
        for sym, subj, expected in cases:
            res = mod.classify({"symbol": sym, "subject": subj, "exDate": "2026-08-06"})
            self.assertEqual(res["kind"], "dividend", f"{sym}: {subj}")
            self.assertAlmostEqual(res["factor"], expected, msg=f"{sym}: {subj}")

    def test_mixed_dividend_and_ncrps_bonus_remain_unresolved(self):
        self.assertIsNone(mod._parse_rupee_dividend_sum("Dividend Rs 5 Per Share & Bonus 1:1"))
        for sym, subj, expected_kind in [
            ("ABC", "Dividend Rs 5 Per Share / Rights 1:1 @ Premium Rs 10", "complex_unadjusted"),
            ("ABC", "Dividend - Rs 5 Per Share & Special Dividend - 8", "unadjusted"),
            ("ABC", "Dividend - Rs 5 Per Share / Special Dividend - 10%", "unadjusted"),
            ("SIYSIL", "Scheme Of Arrangement - Bonus Ncrps 3:1", "unadjusted"),
        ]:
            res = mod.classify({"symbol": sym, "subject": subj, "exDate": "2026-08-21"})
            self.assertEqual(res["kind"], expected_kind, f"{sym}: {subj}")
    def test_nse_dd_mon_yyyy_ex_date(self):
        self.assertEqual(mod.parse_date("18-Dec-2026"), "2026-12-18")
        c = mod.classify({"symbol":"CHOICEIN","subject":"Bonus 1:1","exDate":"18-Dec-2026","faceVal":"10"})
        self.assertEqual(c["ex_date"], "2026-12-18")
        self.assertEqual(c["kind"], "bonus")
        self.assertEqual(c["factor"], 2.0)

if __name__=="__main__": unittest.main()
