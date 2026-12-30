import datetime as dt
import json
import tempfile
import unittest
from pathlib import Path
import production_data_audit as M

class ProductionDataAuditTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.site = Path(self.tmp.name)
        (self.site / "data").mkdir()
        (self.site / "eod").mkdir()

    def tearDown(self):
        self.tmp.cleanup()

    def put(self, path, value):
        target = self.site / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(value), encoding="utf-8")

    def test_reports_all_major_domains_and_partial_gaps(self):
        self.put("data/listing-dates.json", {"schema":"t1-nse-listing-dates-v1","asOfDate":"2026-12-23","count":1200,
            "source":{"provider":"NSE India","sha256":"a"*64,"termsStatus":"not_assessed","dateMeaning":"NSE listing date"}})
        self.put("data/index-membership-history.json", {"schema":"t1-index-membership-pit-v1","count":7100,"indexCount":41,"overlapWarnings":0,
            "source":{"provider":"aditya-jha/nse-historical-membership","commit":"b"*40,"license":"CC0-1.0","sha256":"c"*64,"dataCaveat":"Nifty 500 interval history has documented gaps."},
            "coverage":{"221":{"indexName":"Nifty 500","intervals":900,"symbols":600,"firstEffectiveDate":"2014-01-01","lastEffectiveDate":"2026-12-31"}}})
        self.put("data/annual-eps-history.json", {"schema":"t1-annual-eps-history-v1","asOfDate":"2026-12-22","count":1100,"sourceFiles":1270,"parseErrors":0,
            "basisCounts":{"consolidated":900,"standalone":200},"source":{"provider":"PhdSatyam/Phddata","commit":"d"*40,"license":"CC BY 4.0","flaggedYearsExcluded":300,"dataCaveat":"Annual report extraction is not audited."},"records":{}})
        self.put("data/live-fundamentals.json", {
            "source":"NSE XBRL", "results_qe":"2026-09-30", "holdings_qe":"2026-09-30",
            "fund_count":2, "q":{"AAA":[["2026-09-30"],["2026-06-30"],["2026-03-31"],["2025-12-31"]],"BBB":[["2026-09-30"]]}, "h":{"AAA":[["2026-09-30"],["2026-06-30"],["2026-03-31"],["2025-12-31"]]}, "pledge":{"AAA":[]}, "errors":[]})
        self.put("data/live-events.json", {"count":3,"latest_date":"2026-12-23","errors":[]})
        self.put("data/concall-index.json", {"checked":"2026-12-23","summary_mode":"external_published_only",
            "companies":{"AAA":[{"note":"x","note_url":"https://github.com/prasoonvj-del/concalls/blob/"+("a"*40)+"/summaries/AAA.md"},{"file":"b"*36+".pdf","code":"123456"}]},
            "ai_status":{"status":"not_used"}})
        self.put("data/fii-dii-activity.json", {"status":"partial","latest_date":"2026-12-22","source_latest_date":"2026-12-23","count":2,"source_provenance":{"legacy_history_rows":100},"rows":[{"date":"2026-12-22","fii_net_cr":-999.5,"dii_net_cr":2000.0}]})
        self.put("data/live-deals.json", {"count":1,"window_start":"2025-12-23","window_end":"2026-12-23",
            "classification":"not inferred","sources":{"NSE":{"status":"verified","rows":1},"BSE":{"status":"unavailable","rows":0}}})
        self.put("data/historical-universe-audit.json", {
            "schema":"t1-historical-universe-audit-v1",
            "coverage":{"sessions":12,"candidates":22000,"identityResolved":9000,"membershipResolved":5000,"priceResolved":22000,
                "fullyEligible":4200,"eligiblePct":19.09,"reasonCounts":{"identity_unresolved":1000}},
            "sources":{"symbolSpans":{"repository":"marketcalls/india-index-pit-universe","revision":"f"*40,"license":"MIT",
                "spans":1334,"uniqueIsins":1201,"firstDate":"2014-08-01","latestDate":"2026-11-27"}}})
        self.put("data/forward.json", {"end":"2026-12-22","sessions":405,"retained":True,"retainedReason":"Only 15 continuous symbols were eligible.","ranked":350,"rankingTarget":500,"rankingCoveragePct":70,"sourceGaps":[{"missingSession":"2026-02-01","nextPublishedSession":"2026-02-02"}],
            "sourceTransition":{"from":"2026-12-24","to":"2026-12-23","reason":"Migrated to GitHub-only EOD."}})
        self.put("data/performance.json", {"end":"2026-12-22","inputs":405,"retained":True,"retainedReason":"Only 15 continuous symbols were eligible.","minRanked":320,"rankingTarget":500,"rankingCoveragePct":64,
            "sourceGaps":[{"missingSession":"2026-02-01","nextPublishedSession":"2026-02-02"}],
            "sourceTransition":{"from":"2026-12-24","to":"2026-12-23","reason":"Migrated to GitHub-only EOD."},
            "benchmarkSource":{"repository":"aswinv90/indian-market-historical-data","commit":"e"*40,
                "license":"Non-Commercial Research and Personal Use License","rawSeriesPublished":False}})
        self.put("eod/radar.json", {"latest":"2026-12-22","count":1000,"adjusted":True,
            "adjustment":{"events_received":100,"events_applied":90,"unresolved_events":2}})
        self.put("eod/groups.json", {"latest":"2026-12-22","groups":[1],"sectors":[1],"rrgGroups":[1],
            "matrix":{"stockCount":10,"mappedCount":10},"historicalUniverse":{"archivedSessionCount":1},
            "coverage":{"archivedUniverseCoveragePct":2.3}})
        self.put("eod/breadth.json", {"latest":"2026-12-22","history":[1,2],"coverage":{"universeCount":10}})
        self.put("eod/scan.json", {"latest":"2026-12-22","rows":[1,2],"coverage":{"symbolsEvaluated":2,"fundamentalCoverage":1,"fundamentalYoYCoverage":1,"annualEpsGrowthCoverage":1,"ttmEpsGrowthCoverage":1,"institutionalSponsorshipCoverage":1,"listingDateCoverage":0},"screeners":{"a":[]}})
        self.put("eod/market-health.json", {"latest":"2026-12-22","healthScore":31,"exposurePosture":"Defensive","coverage":{"availableWeight":1}})
        result=M.audit(self.site, dt.datetime(2026,12,23,12,tzinfo=M.IST))
        self.assertEqual(result["schema"],"t1-production-data-quality-v1")
        self.assertEqual(result["datasets"]["fundamentals"]["status"],"healthy")
        self.assertEqual(result["datasets"]["nse_listing_dates"]["status"],"partial")
        self.assertEqual(result["datasets"]["nse_listing_dates"]["securities"],1200)
        self.assertEqual(result["datasets"]["index_membership_history"]["status"],"partial")
        self.assertEqual(result["datasets"]["index_membership_history"]["license"],"CC0-1.0")
        self.assertEqual(result["datasets"]["index_membership_history"]["nifty500_symbols"],600)
        self.assertEqual(result["datasets"]["annual_eps_history"]["status"],"partial")
        self.assertEqual(result["datasets"]["annual_eps_history"]["license"],"CC BY 4.0")
        self.assertEqual(result["datasets"]["annual_eps_history"]["symbols"],1100)
        self.assertEqual(result["datasets"]["annual_eps_history"]["flagged_years_excluded"],300)
        self.assertEqual(result["datasets"]["historical_universe_guard"]["identity_span_provider"],"marketcalls/india-index-pit-universe")
        self.assertEqual(result["datasets"]["historical_universe_guard"]["identity_span_revision"],"f"*40)
        self.assertEqual(result["datasets"]["historical_universe_guard"]["identity_span_count"],1334)
        self.assertEqual(result["datasets"]["historical_universe_guard"]["identity_span_unique_isins"],1201)
        self.assertTrue(any("not necessarily the original IPO date" in n for n in result["datasets"]["nse_listing_dates"]["notes"]))
        self.assertEqual(result["datasets"]["fundamentals"]["quarterly_periods"],4)
        self.assertEqual(result["datasets"]["fundamentals"]["ownership_periods"],4)
        self.assertEqual(result["datasets"]["concalls"]["ai_status"],"not_used")
        self.assertEqual(result["datasets"]["concalls"]["published_summary_links"],1)
        self.assertEqual(result["datasets"]["concalls"]["unlinked_call_items"],1)
        self.assertEqual(result["datasets"]["concalls"]["summary_mode"],"external_published_only")
        self.assertEqual(result["datasets"]["deals"]["status"],"partial")
        self.assertEqual(result["datasets"]["institutional_flows"]["status"],"partial")
        self.assertEqual(result["datasets"]["institutional_flows"]["source_latest_date"],"2026-12-23")
        self.assertTrue(any("retained from T1" in n for n in result["datasets"]["institutional_flows"]["notes"]))
        self.assertEqual(result["datasets"]["institutional_flows"]["fii_net_cr"],-999.5)
        self.assertEqual(result["datasets"]["eod_radar"]["status"],"partial")
        self.assertEqual(result["datasets"]["eod_radar"]["source_terms_status"],"not_assessed")
        self.assertEqual(result["datasets"]["historical_study"]["status"],"partial")
        self.assertEqual(len(result["datasets"]["historical_study"]["source_gaps"]),1)
        self.assertIsNotNone(result["datasets"]["historical_study"]["source_transition"])
        self.assertEqual(result["datasets"]["historical_study"]["ranking_coverage_pct"],70)
        self.assertTrue(result["datasets"]["historical_study"]["retained"])
        self.assertIn("15", result["datasets"]["historical_study"]["retained_reason"])
        self.assertEqual(result["datasets"]["historical_performance"]["status"],"partial")
        self.assertFalse(result["datasets"]["historical_performance"]["raw_benchmark_series_published"])
        self.assertIsNotNone(result["datasets"]["historical_performance"]["source_transition"])
        self.assertEqual(result["datasets"]["historical_performance"]["ranking_coverage_pct"],64)
        self.assertTrue(result["datasets"]["historical_performance"]["retained"])
        self.assertIn("15", result["datasets"]["historical_performance"]["retained_reason"])
        self.assertIn("Non-Commercial",result["datasets"]["historical_performance"]["benchmark_license"])
        self.assertEqual(result["datasets"]["corporate_actions"]["unresolved"],2)
        self.assertEqual(result["datasets"]["point_in_time_universe"]["status"],"partial")
        self.assertEqual(result["datasets"]["breadth"]["sessions"],2)
        self.assertEqual(result["datasets"]["scanner"]["status"],"partial")
        self.assertEqual(result["datasets"]["scanner"]["quarterly_fundamental_coverage"],1)
        self.assertEqual(result["datasets"]["scanner"]["listing_date_coverage"],0)
        self.assertEqual(result["datasets"]["scanner"]["annual_eps_growth_coverage"],1)
        self.assertEqual(result["datasets"]["scanner"]["ttm_eps_growth_coverage"],1)
        self.assertEqual(result["datasets"]["scanner"]["institutional_ownership_change_coverage"],1)
        self.assertTrue(any("Verified listing dates" in n for n in result["datasets"]["scanner"]["notes"]))
        self.assertEqual(result["overall_status"],"attention")
        self.assertEqual(result["last_verified_close"], "2026-12-22")
        self.assertTrue(result["next_retry_note"])
        rec_ids = [r["dataset"] for r in result["reconciliation"]]
        self.assertEqual(rec_ids, ["picker_eq", "browser_radar", "breadth", "groups_matrix", "scanner", "liquid_research"])
        self.assertTrue(result["datasets"]["scanner"]["impact"])
        self.assertTrue(result["datasets"]["scanner"]["remedy"])

    def test_missing_files_are_explicit_not_zero_filled(self):
        result=M.audit(self.site, dt.datetime(2026,12,23,12,tzinfo=M.IST))
        self.assertEqual(result["datasets"]["fundamentals"]["status"],"unavailable")
        self.assertEqual(result["datasets"]["nse_listing_dates"]["status"],"unavailable")
        self.assertEqual(result["datasets"]["index_membership_history"]["status"],"unavailable")
        self.assertEqual(result["datasets"]["annual_eps_history"]["status"],"unavailable")
        self.assertIn("missing", result["datasets"]["fundamentals"]["notes"][0])
        self.assertEqual(result["datasets"]["scanner"]["status"],"unavailable")
        self.assertTrue(result["datasets"]["scanner"]["impact"])

if __name__ == "__main__":
    unittest.main()
