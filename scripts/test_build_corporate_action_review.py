import importlib.util, unittest
from pathlib import Path

SPEC=importlib.util.spec_from_file_location("ca_review",Path(__file__).with_name("build_corporate_action_review.py"))
M=importlib.util.module_from_spec(SPEC);SPEC.loader.exec_module(M)

class CorporateActionReviewTests(unittest.TestCase):
    def test_unresolved_events_are_grouped_and_require_official_evidence(self):
        p={"adjustment_provenance":{"as_of":"2026-12-23","source":"NSE corporate-actions API",
            "source_terms_status":"not_assessed","events_received":5,"events_applied":2,
            "unresolved_events":[
                {"symbol":"ABC","ex_date":"2025-06-01","kind":"complex_unadjusted","subject":"Demerger of ABC Ltd","reason":"Terms require non-standard valuation; not guessed"},
                {"symbol":"XYZ","ex_date":"2025-07-01","kind":"unadjusted","subject":"Interim dividend","reason":"No validated adjustment pattern matched; event left unadjusted"},
                {"symbol":"ABC","ex_date":"2025-06-01","kind":"complex_unadjusted","subject":"Demerger of ABC Ltd","reason":"Terms require non-standard valuation; not guessed"}]}}
        out=M.build(p)
        self.assertEqual(out["eventsUnresolved"],3)
        self.assertEqual(out["summary"][0]["count"],2)
        self.assertEqual(out["events"][0]["symbol"],"ABC")
        self.assertIn("official NSE/BSE issuer disclosure",out["events"][0]["evidenceRequired"])
        self.assertIn("No adjustment factor is inferred",out["policy"])
        self.assertEqual(out["sourceTermsStatus"],"not_assessed")

    def test_empty_queue_is_valid(self):
        out=M.build({"adjustment_provenance":{"unresolved_events":[]}})
        self.assertEqual(out["eventsUnresolved"],0)
        self.assertEqual(out["events"],[])

if __name__=="__main__":
    unittest.main()
