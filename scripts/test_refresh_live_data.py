#!/usr/bin/env python3
"""Deterministic unit tests for scripts/refresh_live_data.py."""
from __future__ import annotations

import sys
import unittest
import tempfile
import json
import subprocess
import urllib.request
from unittest.mock import patch
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import refresh_live_data as R


class TestRefreshLiveData(unittest.TestCase):
    def test_transient_download_failure_retries_but_not_permanent_errors(self):
        url = R.DESK_BASE + "index.json"
        with patch.object(R, "_RAW_OPENER") as opener, patch.object(R.time, "sleep"):
            response = opener.open.return_value
            response.__enter__.return_value.geturl.return_value = url
            response.__enter__.return_value.read.return_value = b"{}"
            opener.open.side_effect = [TimeoutError(), response]
            self.assertEqual(R._fetch_json(url), {})
            self.assertEqual(opener.open.call_count, 2)
            opener.open.side_effect = R.urllib.error.HTTPError(url, 404, "missing", {}, None)
            with self.assertRaises(R.urllib.error.HTTPError):
                R._fetch_json(url)
            self.assertEqual(opener.open.call_count, 3)

    def test_upstream_raw_github_allowlist_and_redirect_block(self):
        self.assertTrue(R._safe_raw_source_url(R.EKDOST_BASE + "status.json"))
        self.assertTrue(R._safe_raw_source_url(R.DESK_BASE + "index.json"))
        self.assertFalse(R._safe_raw_source_url("https://raw.githubusercontent.com/attacker/repo/main/data.json"))
        self.assertFalse(R._safe_raw_source_url("http://raw.githubusercontent.com/SandeepMandhan/ekdost-nse-data/main/status.json"))
        self.assertFalse(R._safe_raw_source_url("https://raw.githubusercontent.com/SandeepMandhan/ekdost-nse-data/main/../attacker.json"))
        handler = R.NoRedirect()
        req = urllib.request.Request(R.EKDOST_BASE + "status.json")
        self.assertIsNone(handler.redirect_request(req, None, 302, "Found", {}, "https://evil.example/data.json"))

    def test_parse_ann_csv_filters_bad_links_and_future(self):
        csv_text = (
            "date,symbol,subject,text,link\n"
            "2026-12-20,ZENTEC,Press Release,Zen order win received,https://nsearchives.nseindia.com/corporate/ZENTEC.pdf\n"
            "2026-12-20,BADSYM,Notice,Phishing,https://evil.example.com/a.pdf\n"
            "2099-01-01,FUTURE,Notice,Future row,https://nsearchives.nseindia.com/a.pdf\n"
        )
        rows = R.parse_ann_csv(csv_text, "2026-12-01", "2026-12-20")
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["symbol"], "ZENTEC")
        self.assertIn("order_win", rows[0]["tags"])
        self.assertEqual(rows[1]["url"], "")

    def test_parse_events_csv_board_and_ex(self):
        csv_text = (
            "date,symbol,kind,text\n"
            "2026-12-24,RELIANCE,board,To consider Q3 results\n"
            "2026-12-26,TCS,ex,Interim Dividend Rs 10\n"
            "2026-12-26,NOPE,other,Ignored\n"
        )
        rows = R.parse_events_csv(csv_text, "2026-12-15")
        self.assertEqual(len(rows), 2)
        self.assertIn("board_meeting", rows[0]["tags"])
        self.assertIn("dividend", rows[1]["tags"])

    def test_dedupe_events_prefers_latest_and_unique_url(self):
        evs = [
            {"symbol": "A", "date": "2026-12-19", "title": "S", "summary": "T", "url": "https://nsearchives.nseindia.in/x.pdf"},
            {"symbol": "A", "date": "2026-12-19", "title": "S", "summary": "T", "url": "https://nsearchives.nseindia.com/x.pdf"},
            {"symbol": "B", "date": "2026-12-20", "title": "S", "summary": "T2", "url": ""},
        ]
        out = R.dedupe_events(evs)
        self.assertEqual(len(out), 2)
        self.assertEqual(out[0]["symbol"], "B")

    def test_parse_fund_shard_validates_xbrl_and_computes_opm(self):
        doc = {
            "RELIANCE": {
                "n": "Reliance Industries",
                "qe": "2026-09-30",
                "nat": "Consolidated",
                "filed": "30-Oct-2026 21:32:55",
                "x": "https://nsearchives.nseindia.com/corporate/ixbrl/TEST.html",
                "finco": False,
                "q": {"rev": 1000.0, "op": 200.0, "pat": 100.0, "eps": 5.5, "e": "2026-09-30"},
                "qs": [{"e": "2026-06-30", "rev": 900.0, "op": 180.0, "pat": 90.0, "eps": 5.0}],
                "ttm": {"eps": 20.1},
                "sh": 1000000,
            },
            "FAKE": {
                "n": "Bad URL",
                "qe": "2026-09-30",
                "nat": "Consolidated",
                "filed": "30-Oct-2026",
                "x": "https://example.com/fake.xml",
                "q": {"rev": 100.0, "pat": 10.0},
            },
        }
        q, m = R.parse_fund_shard(doc, "2026-12-20")
        self.assertIn("RELIANCE", q)
        self.assertNotIn("FAKE", q)
        self.assertEqual(q["RELIANCE"][0], ["2026-09-30", 1000.0, 100.0, 5.5, 200.0, 20.0])
        self.assertEqual(m["RELIANCE"]["ttm_eps"], 20.1)

    def test_parse_holdings_doc_normalizes_retail_other(self):
        doc = {
            "qe": "2026-09-30",
            "rows": {
                "360ONE": {
                    "sym": "360ONE",
                    "qe": "2026-09-30",
                    "filed": "19-OCT-2026 19:14:41",
                    "xbrl": "https://nsearchives.nseindia.com/corporate/xbrl/SHP_1.xml",
                    "promoter": 6.18,
                    "fii": 53.97,
                    "dii": 23.67,
                    "mf": 18.41,
                    "public": 93.82,
                }
            },
        }
        h = R.parse_holdings_doc(doc, "2026-09-30", "2026-12-20")
        self.assertIn("360ONE", h)
        # Retail/other = 100 - 6.18 - 53.97 - 23.67 = 16.18 (NOT 93.82!)
        self.assertEqual(len(h["360ONE"]), 1)
        self.assertEqual(h["360ONE"][0][0], "2026-09-30")
        self.assertAlmostEqual(h["360ONE"][0][4], 16.18, places=2)
        self.assertEqual(h["360ONE"][0][9], 18.41)
        self.assertEqual(h["360ONE"][0][10], "https://nsearchives.nseindia.com/corporate/xbrl/SHP_1.xml")

    def test_parse_holdings_preserves_missing_buckets_as_unknown(self):
        doc = {
            "qe": "2026-09-30",
            "rows": {
                "ABC": {
                    "qe": "2026-09-30",
                    "filed": "19-OCT-2026",
                    "xbrl": "https://nsearchives.nseindia.com/corporate/xbrl/SHP_2.xml",
                    "promoter": 40.0,
                    "fii": 12.5,
                    "dii": None,
                    "mf": None,
                }
            },
        }
        h = R.parse_holdings_doc(doc, "2026-09-30", "2026-12-20")
        self.assertEqual(h["ABC"][0][1], 40.0)
        self.assertEqual(h["ABC"][0][2], 12.5)
        self.assertIsNone(h["ABC"][0][3])
        self.assertIsNone(h["ABC"][0][4])

    def test_hydrator_accepts_ownership_when_quarterly_results_are_unavailable(self):
        source = (Path(__file__).resolve().parent / "core" / "fundamentals_runtime.js").read_text(encoding="utf-8")
        self.assertIn("!companies && !Object.keys(qMerged).length && !Object.keys(h).length", source)
        core = (Path(__file__).resolve().parent / "upgrade_core.js").read_text(encoding="utf-8")
        self.assertIn("const baseH = { ...(fiiData?.h || {}), ...(liveMc?.h || {}) };", core)
        self.assertIn("...(liveMc?.h || {})", core)

    def test_live_hydrator_refreshes_shared_snapshot_reference(self):
        source = (Path(__file__).resolve().parent / "core" / "fundamentals_runtime.js").read_text(encoding="utf-8")
        self.assertIn("fetch('./data/company-metrics-baseline.json'", source)
        self.assertIn("const qMerged = { ...(baseMc.q || {}) };", source)
        self.assertIn("byPeriod.set(String(row[0]), row);", source)
        self.assertIn("h: { ...(baseMc.h || {}), ...h }", source)
        self.assertIn("p: baseMc.p || {}", source)
        self.assertIn("s: baseMc.s || {}", source)
        self.assertIn("fundamentalsDate, baselineSource", source)
        self.assertNotIn("mcDate = d.holdings_qe", source)

    def test_baseline_metrics_file_exports_provider_metrics_cleanly(self):
        baseline_path = Path(__file__).resolve().parent.parent / "data" / "company-metrics-baseline.json"
        baseline = json.loads(baseline_path.read_text(encoding="utf-8"))
        mc = baseline.get("mc") or baseline
        self.assertEqual(baseline.get("asOf"), "2026-12-13")
        self.assertGreaterEqual(len(mc.get("m") or {}), 3000)
        self.assertIn("360ONE", mc["m"])
        self.assertEqual(mc["m"]["360ONE"][1], 51353.17)
        self.assertEqual(mc["m"]["360ONE"][2], 43.9)
        runtime_src = (Path(__file__).resolve().parent / "core" / "fundamentals_runtime.js").read_text(encoding="utf-8")
        self.assertIn("var mcFull = { q: {}, h: {}, m: {}, p: {}, s: {}, i: [] };", runtime_src)
        self.assertIn("company-metrics-baseline.json", runtime_src)

    def test_refresh_fundamentals_merges_five_quarter_histories(self):
        qes = ["2026-09-30", "2026-06-30", "2026-03-31", "2025-12-31", "2025-09-30", "2025-06-30", "2025-03-31", "2024-12-31", "2024-09-30", "2024-06-30", "2024-03-31", "2023-12-31"]
        filed = ["30-Oct-2026", "30-Jul-2026", "30-Apr-2026", "30-Jan-2026", "30-Oct-2025", "30-Jul-2025", "30-Apr-2025", "30-Jan-2025", "30-Oct-2024", "30-Jul-2024", "30-Apr-2024", "30-Jan-2024"]

        def fake_json(url, timeout=15):
            if "/fund/" in url:
                return {}
            qe = url.rsplit("/", 1)[-1].removesuffix(".json")
            i = qes.index(qe)
            return {
                "qe": qe,
                "rows": {
                    "ABC": {
                        "qe": qe, "filed": filed[i],
                        "xbrl": "https://nsearchives.nseindia.com/corporate/xbrl/SHP_TEST.xml",
                        "promoter": 40.0, "fii": 10.0 + i, "dii": 5.0,
                    }
                },
            }

        pledge = b"symbol,date,pledged_pct_of_promoter,pledged_pct_of_total\n"
        with tempfile.TemporaryDirectory() as tmp:
            with patch.object(R, "_fetch_json", side_effect=fake_json), patch.object(R, "_fetch_bytes", return_value=pledge):
                result = R.refresh_fundamentals(Path(tmp), "2026-12-20", {"holdings_qe": qes})
            self.assertEqual(result["holdings_qe"], qes[0])
            self.assertEqual(len(result["h"]["ABC"]), 12)
            self.assertEqual([row[0] for row in result["h"]["ABC"]], qes)
            self.assertEqual(result["h"]["ABC"][0][2], 10.0)
            self.assertEqual(result["holdings_periods_checked"], qes)
            self.assertEqual(result["holdings_periods_with_data"], qes)
            self.assertEqual(result["holdings_periods_requested"], 12)
            self.assertEqual(result["source_terms_status"], "unverified")


    def test_parse_fund_statement_doc_preserves_full_reported_components_and_provenance(self):
        doc = {
            "ABC": {
                "n": "ABC Limited", "qe": "2026-09-30", "nat": "Consolidated",
                "filed": "30-Oct-2026 21:32:55",
                "x": "https://nsearchives.nseindia.com/corporate/ixbrl/TEST.html",
                "finco": False, "sh": 1000000,
                "q": {"rev": 1000, "op": 200, "pat": 100, "pbt": 130, "eps": 5.5,
                      "oi": 10, "fin": 20, "dep": 10, "exc": 2, "tax": 30,
                      "s": "2026-07-01", "e": "2026-09-30"},
                "ytd": {"rev": 1800, "pat": 180, "e": "2026-09-30"},
                "fy": {"rev": 4000, "op": 700, "pat": 350, "eps": 18.0, "e": "2026-03-31"},
                "ttm": {"rev": 3900, "pat": 340, "eps": 17.5},
                "qs": [{"e": "2026-06-30", "rev": 800, "op": 150, "pat": 80}],
                "revision_history": [{"filed": "02-Nov-2026 10:00:00", "type": "Revision",
                                      "remarks": "Correction", "x": "https://nsearchives.nseindia.com/corporate/ixbrl/REV.html"}]
            }
        }
        got = R.parse_fund_statement_doc(doc, "2026-12-20")["ABC"]
        self.assertEqual(got["quarter"]["pbt"], 130.0)
        self.assertEqual(got["quarter"]["oi"], 10.0)
        self.assertEqual(got["latest_full_year"]["rev"], 4000.0)
        self.assertEqual(got["quarterly_history"][0]["e"], "2026-06-30")
        self.assertEqual(got["filed_date"], "2026-10-30")
        self.assertEqual(got["revision_history"][0]["submission_type"], "Revision")
        self.assertTrue(got["revision_history_available"])
        self.assertNotIn("balance_sheet", got)
        self.assertNotIn("cash_flow", got)

    def test_parse_fund_statement_doc_rejects_unverified_filing_links(self):
        doc = {"ABC": {"qe": "2026-09-30", "nat": "Standalone", "filed": "30-Oct-2026",
                       "x": "https://evil.example.com/TEST.html", "q": {"rev": 10, "pat": 1}}}
        self.assertEqual(R.parse_fund_statement_doc(doc, "2026-12-20"), {})


    def test_normalize_ownership_history_parses_legacy_csv_and_deduplicates_period(self):
        raw = "2026-09-30,6.18,53.97,23.67,16.18,,,,2026-10-19,18.41,https://nsearchives.nseindia.com/corporate/xbrl/SHP_1741965_19102026071436_WEB.xml"
        structured = ["2026-09-30", 6.18, 53.97, 23.67, 16.18, None, None, None,
                      "2026-10-19", 18.41,
                      "https://nsearchives.nseindia.com/corporate/xbrl/SHP_1741965_19102026071436_WEB.xml"]
        rows = R.normalize_ownership_history([[raw], structured], "2026-12-22")
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0][0:5], ["2026-09-30", 6.18, 53.97, 23.67, 16.18])
        self.assertEqual(rows[0][8], "2026-10-19")
        self.assertEqual(rows[0][9], 18.41)
        self.assertTrue(rows[0][10].endswith("SHP_1741965_19102026071436_WEB.xml"))

    def test_normalize_ownership_history_rejects_bad_period_and_url(self):
        rows = R.normalize_ownership_history([
            ["2026-09-30", 10, 20, 30, 40, None, None, None, "2026-10-19", 5,
             "https://evil.example.com/x.xml"],
            ["bad-date", 10, 20, 30, 40],
        ], "2026-12-22")
        # Invalid source URLs are stripped, but valid quarterly ownership
        # figures must survive so one bad link cannot erase the filing.
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0][0:5], ["2026-09-30", 10, 20, 30, 40])
        self.assertEqual(rows[0][8], "2026-10-19")
        self.assertEqual(rows[0][10], "")

    def test_normalize_ownership_history_preserves_bse_shp_pledge_only(self):
        bse_url = "https://www.bseindia.com/xml-data/corpfiling/AttachHis/SHP_12345_WEB.xml"
        rows = R.normalize_ownership_history([
            ["2026-09-30", 50, 10, 5, 35, None, None, 12.34, "2026-10-19", None, bse_url],
            ["2026-06-30", 50, 10, 5, 35, None, None, 12.34, "2026-07-19", None,
             "https://nsearchives.nseindia.com/corporate/xbrl/SHP_1.xml"],
            ["2026-03-31", 50, 10, 5, 35, None, None, 12.34, "2026-04-19", None,
             bse_url + "?evil=1"],
            ["2025-12-31", 50, 10, 5, 35, None, None, True, "2026-01-19", None, bse_url],
        ], "2026-12-22")
        by_q = {r[0]: r for r in rows}
        self.assertEqual(by_q["2026-09-30"][7], 12.34)
        self.assertEqual(by_q["2026-09-30"][10], bse_url)
        self.assertIsNone(by_q["2026-06-30"][7])
        self.assertEqual(by_q["2026-06-30"][10], "https://nsearchives.nseindia.com/corporate/xbrl/SHP_1.xml")
        self.assertIsNone(by_q["2026-03-31"][7])
        self.assertEqual(by_q["2026-03-31"][10], "")
        self.assertIsNone(by_q["2025-12-31"][7])

    def test_parse_pledge_csv(self):
        txt = "symbol,date,promoter_pct,pledged_pct_of_promoter,pledged_pct_of_total\n360ONE,2026-09-30,6.18,12.5,0.77\n"
        out = R.parse_pledge_csv(txt, "2026-12-20")
        self.assertEqual(out["360ONE"], ["2026-09-30", 12.5, 0.77])


if __name__ == "__main__":
    unittest.main()
