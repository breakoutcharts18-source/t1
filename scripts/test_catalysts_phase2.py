#!/usr/bin/env python3
"""Comprehensive Phase 2 unit & pilot-10 acceptance tests for Events & Catalysts."""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

from adapters import (
    concalls_adapter,
    ekdost_adapter,
    fiscal_quarter,
    fundamentals_desk_adapter,
    parse_ist_datetime,
    safe_exchange_url,
    unavailable_adapters,
)
import build_catalysts_store as store
import build_company_master_v2 as master_v2
from catalyst_classifier import classify_event, detect_status_hint


class TestAdaptersAndClassifier(unittest.TestCase):
    def test_ist_datetime_never_invents_time(self):
        d, t, iso = parse_ist_datetime("2026-12-20")
        self.assertEqual((d, t, iso), ("2026-12-20", None, None))
        d2, t2, iso2 = parse_ist_datetime("18:42:15", fallback_date="2026-12-20")
        self.assertEqual((d2, t2, iso2), ("2026-12-20", "18:42:15", "2026-12-20T18:42:15+05:30"))
        d3, t3, iso3 = parse_ist_datetime("2026-12-20T12:00:00Z")
        self.assertEqual((d3, t3, iso3), ("2026-12-20", "17:30:00", "2026-12-20T17:30:00+05:30"))

    def test_fiscal_quarter_apr_mar(self):
        self.assertEqual(fiscal_quarter("2026-04-01"), "Q1 FY27")
        self.assertEqual(fiscal_quarter("2026-07-15"), "Q2 FY27")
        self.assertEqual(fiscal_quarter("2026-12-29"), "Q3 FY27")
        self.assertEqual(fiscal_quarter("2027-01-10"), "Q4 FY27")

    def test_exchange_url_allowlist(self):
        self.assertTrue(safe_exchange_url("https://nsearchives.nseindia.com/corporate/TCS_Q3.pdf"))
        self.assertTrue(safe_exchange_url("https://www.bseindia.com/xml-data/corpfiling/AttachLive/abc.pdf"))
        self.assertEqual(safe_exchange_url("http://nsearchives.nseindia.com/a.pdf"), "")
        self.assertEqual(safe_exchange_url("https://evil.example/corporate/a.pdf"), "")
        self.assertEqual(safe_exchange_url("https://user:pass@www.nseindia.com/a.pdf"), "")

    def test_classifier_covers_all_checklist_groups(self):
        cases = [
            ("Earnings Call Transcript", "Transcript of Q2 FY27 earnings call", "transcript.pdf", ("transcript", "investor_comm")),
            ("Audio Recording", "Audio recording of earnings conference call", "audio.pdf", ("concall_audio", "investor_comm")),
            ("Investor Presentation", "Q2 FY27 earnings deck uploaded", "", ("presentation", "investor_comm")),
            ("Analyst / Investor Meet", "Schedule of Q2 FY27 conference call; transcript will follow", "", ("concall_schedule", "investor_comm")),
            ("Outcome of Board Meeting", "Approved unaudited financial results for Q2 FY27", "", ("results", "results")),
            ("Board Meeting Intimation", "Meeting to consider quarterly results", "", ("board_meeting_notice", "results")),
            ("Press Release", "Company bagged order win worth Rs 500 cr", "", ("order_win", "business")),
            ("Capex Update", "Greenfield capacity expansion approved", "", ("capex", "business")),
            ("Commercial Production", "New unit commissioning achieved", "", ("commissioning", "business")),
            ("Acquisition", "Board approved acquisition of subsidiary", "", ("acquisition", "business")),
            ("Scheme of Arrangement", "Demerger of commercial vehicle unit", "", ("demerger", "business")),
            ("USFDA Approval", "Received USFDA approval for ANDA", "", ("approval", "business")),
            ("Interim Dividend", "Declared interim dividend of Rs 10", "", ("dividend", "capital")),
            ("Bonus Issue", "1:1 bonus issue recommended", "", ("bonus", "capital")),
            ("Stock Split", "Sub-division of equity shares from Rs 10 to Rs 2", "", ("split", "capital")),
            ("Buyback", "Board approved buyback of shares", "", ("buyback", "capital")),
            ("QIP", "Opened qualified institutional placement", "", ("qip", "capital")),
            ("Preferential Issue", "Preferential allotment of warrants", "", ("preferential_issue", "capital")),
            ("Rights Issue", "Rights issue letter of offer", "", ("rights", "capital")),
            ("Insider Trading", "Disclosure under PIT Reg Form C", "", ("insider_trade", "ownership")),
            ("Pledge", "Creation of pledge on promoter shares", "", ("pledge", "ownership")),
            ("Takeover", "Disclosure under SAST Reg 29(2)", "", ("takeover_disclosure", "ownership")),
            ("Shareholding Pattern", "Shareholding pattern under Reg 31", "", ("shareholding", "ownership")),
            ("Auditor Resignation", "Resignation of statutory auditor", "", ("auditor_exit", "risk")),
            ("CFO Resignation", "Resignation of Chief Financial Officer", "", ("kmp_exit", "risk")),
            ("Credit Rating", "ICRA downgraded credit rating", "", ("rating_change", "risk")),
            ("Litigation", "Arbitration dispute disclosure", "", ("litigation", "risk")),
            ("Penalty", "GST demand and penalty levied", "", ("penalty", "risk")),
            ("Fraud", "Forensic audit ordered", "", ("fraud", "risk")),
            ("Default", "Defaulted on debt; NCLT petition", "", ("default", "risk")),
            ("SEBI Order", "Show cause notice from SEBI", "", ("regulator_action", "risk")),
            ("ASM Framework", "Placed under ASM surveillance", "", ("surveillance", "risk")),
        ]
        for subj, txt, url, expected in cases:
            with self.subTest(subj=subj):
                self.assertEqual(classify_event(subj, txt, url=url), expected)

    def test_status_hint_detection(self):
        self.assertEqual(detect_status_hint("Board Meeting", "Meeting rescheduled to 15 Nov"), "rescheduled")
        self.assertEqual(detect_status_hint("Board Meeting", "Meeting cancelled"), "cancelled")
        self.assertEqual(detect_status_hint("Financial Results", "Revised corrigendum to Q2 FY27 results"), "revised")
        self.assertEqual(detect_status_hint("Financial Results", "Q2 FY27 unaudited results"), "confirmed")

    def test_fundamentals_desk_adapter_preserves_ist_time(self):
        doc = {
            "date": "2026-10-20",
            "generated": "2026-10-20T20:00:00+05:30",
            "announcements": [
                {
                    "sym": "TCS",
                    "subj": "Outcome of Board Meeting",
                    "text": "Approved unaudited financial results for Q2 FY27",
                    "time": "2026-10-20 16:05:22",
                    "receivedAt": "2026-10-20 16:04:10",
                    "pdf": "https://nsearchives.nseindia.com/corporate/TCS_Q2.pdf",
                },
                {
                    "sym": "INFY",
                    "subj": "General Update",
                    "text": "No timestamp provided",
                    "pdf": "https://nsearchives.nseindia.com/corporate/INFY_UPD.pdf",
                },
                {
                    "sym": "BAD",
                    "subj": "Bad link",
                    "text": "Should drop URL",
                    "pdf": "https://evil.example/fake.pdf",
                },
            ],
        }
        rows = fundamentals_desk_adapter.parse_day_doc(
            doc, expected_date="2026-10-20", today="2026-12-29", ingested_at_utc="2026-12-29T00:00:00+00:00"
        )
        self.assertEqual(len(rows), 3)
        self.assertEqual(rows[0]["time_ist"], "16:05:22")
        self.assertEqual(rows[0]["disseminated_at_ist"], "2026-10-20T16:05:22+05:30")
        self.assertEqual(rows[0]["received_at_ist"], "2026-10-20T16:04:10+05:30")
        self.assertIsNone(rows[1]["time_ist"])
        self.assertIsNone(rows[2]["url"])

    def test_ekdost_adapter_and_unavailable_stubs(self):
        csv_text = (
            "date,symbol,subject,text,link\n"
            "2026-10-15,LT,Press Release,Order win received from metro authority,https://nsearchives.nseindia.com/corporate/LT_1.pdf\n"
        )
        res = ekdost_adapter.parse_announcements_csv(
            csv_text, floor_date="2026-06-01", today="2026-12-29", ingested_at_utc="2026-12-29T00:00:00+00:00"
        )
        self.assertEqual(res["count"], 1)
        self.assertIsNone(res["filings"][0]["time_ist"])
        self.assertEqual(res["filings"][0]["category"], "order_win")
        self.assertEqual(res["licence_status"], "unverified")

        stubs = unavailable_adapters.build_unavailable_statuses()
        self.assertTrue(len(stubs) >= 5)
        self.assertTrue(all(s["status"] == "unavailable" and s["count"] == 0 and s["filings"] == [] for s in stubs))

    def test_concalls_adapter_maps_bse_transcripts(self):
        doc = {
            "schema": 2,
            "checked": "2026-12-28T10:00+05:30",
            "companies": {
                "TCS": [
                    {
                        "date": "2026-10-16",
                        "period": "Q2 FY27",
                        "code": "532540",
                        "file": "12345678-1234-1234-1234-1234567890ab.pdf",
                        "pdf": "https://www.bseindia.com/xml-data/corpfiling/AttachLive/12345678-1234-1234-1234-1234567890ab.pdf",
                        "company": "TCS Ltd",
                        "note_url": "https://github.com/prasoonvj-del/concalls/blob/" + ("a" * 40) + "/summaries/TCS/TCS%20-%20Q2%20FY27.md",
                    }
                ]
            },
        }
        res = concalls_adapter.parse_concall_index(
            doc, floor_date="2026-06-01", today="2026-12-29", ingested_at_utc="2026-12-29T00:00:00+00:00"
        )
        self.assertEqual(res["count"], 1)
        f = res["filings"][0]
        self.assertEqual(f["exchange"], "BSE")
        self.assertEqual(f["bse_code"], "532540")
        self.assertEqual(f["category"], "transcript")
        self.assertEqual(f["fiscal_quarter"], "Q2 FY27")
        self.assertIsNone(f["time_ist"])


class TestCompanyMasterV2(unittest.TestCase):
    def test_immutable_company_id_survives_isin_and_symbol_change(self):
        prev = master_v2.build_company_master(
            company_master={
                "companies": [
                    {"symbol": "OLDCO.NS", "source_symbol": "OLDCO", "exchange": "XNSE", "isin": "INE001A01010", "company_name": "Old Co Ltd", "sector": "IT"}
                ]
            },
            as_of_date="2026-01-10",
        )
        old_id = prev["companies"][0]["company_id"]
        self.assertTrue(old_id.startswith("CMP-"))
        self.assertNotEqual(old_id, "INE001A01010")

        updated = master_v2.build_company_master(
            company_master={
                "companies": [
                    {"symbol": "NEWCO.NS", "source_symbol": "NEWCO", "exchange": "XNSE", "isin": "INE001A01028", "company_name": "New Co Ltd", "sector": "IT"}
                ]
            },
            symbol_history_doc={
                "changes": [{"oldSymbol": "OLDCO", "newSymbol": "NEWCO", "effectiveDate": "2026-06-15"}]
            },
            previous=prev,
            as_of_date="2026-06-16",
        )
        co = updated["companies"][0]
        self.assertEqual(co["company_id"], old_id)
        self.assertEqual(co["isin_current"], "INE001A01028")
        self.assertEqual(len(co["isin_history"]), 2)
        self.assertEqual(co["isin_history"][0]["isin"], "INE001A01010")
        self.assertIsNone(co["sector_index"])


class TestDedupRescheduleAndPilot10(unittest.TestCase):
    def test_cross_exchange_dedup_earliest_time_and_revision_chain(self):
        f_nse = fundamentals_desk_adapter.parse_day_doc(
            {
                "date": "2026-10-15",
                "announcements": [
                    {
                        "sym": "TCS",
                        "subj": "Financial Results",
                        "text": "Q2 FY27 unaudited financial results approved",
                        "time": "2026-10-15 16:08:00",
                        "pdf": "https://nsearchives.nseindia.com/corporate/TCS_RES.pdf",
                    }
                ],
            },
            expected_date="2026-10-15",
            today="2026-12-29",
            ingested_at_utc="2026-12-29T00:00:00+00:00",
        )[0]
        f_bse = dict(f_nse)
        f_bse["id"] = "FIL-BSE-RES1"
        f_bse["exchange"] = "BSE"
        f_bse["url"] = "https://www.bseindia.com/xml-data/corpfiling/AttachLive/11111111-1111-1111-1111-111111111111.pdf"
        f_bse["time_ist"] = "16:03:00"
        f_bse["disseminated_at_ist"] = "2026-10-15T16:03:00+05:30"

        f_rev = fundamentals_desk_adapter.parse_day_doc(
            {
                "date": "2026-10-16",
                "announcements": [
                    {
                        "sym": "TCS",
                        "subj": "Revised Financial Results",
                        "text": "Corrigendum to Q2 FY27 financial results",
                        "time": "2026-10-16 09:10:00",
                        "pdf": "https://nsearchives.nseindia.com/corporate/TCS_RES_REV.pdf",
                    }
                ],
            },
            expected_date="2026-10-16",
            today="2026-12-29",
            ingested_at_utc="2026-12-29T00:00:00+00:00",
        )[0]

        filings, events = store.build_company_events("CMP-TCS", [f_nse, f_bse, f_rev])
        self.assertEqual(len(events), 1)
        ev = events[0]
        self.assertEqual(ev["exchanges"], ["BSE", "NSE"])
        self.assertEqual(ev["time_ist"], "16:03:00")
        self.assertEqual(ev["event_time_ist"], "2026-10-15T16:03:00+05:30")
        self.assertEqual(ev["revision_count"], 1)
        self.assertEqual(len(ev["filing_ids"]), 3)
        rev_row = next(x for x in filings if x["id"] == f_rev["id"])
        self.assertIsNotNone(rev_row["replaces_id"])

    def test_rescheduled_meeting_never_two_confirmed(self):
        csv_text = (
            "date,symbol,kind,text\n"
            "2026-10-12,INFY,board,Board meeting to consider Q2 FY27 financial results\n"
            "2026-10-18,INFY,board,Board meeting rescheduled to 18 Oct for Q2 FY27 financial results\n"
        )
        res = ekdost_adapter.parse_events_csv(csv_text, floor_date="2026-06-01", ingested_at_utc="2026-12-29T00:00:00+00:00")
        _, events = store.build_company_events("CMP-INFY", res["filings"])
        confirmed = [e for e in events if e["status"] == "confirmed"]
        resched = [e for e in events if e["status"] == "rescheduled"]
        self.assertEqual(len(confirmed), 1)
        self.assertEqual(confirmed[0]["date_ist"], "2026-10-18")
        self.assertEqual(len(resched), 1)
        self.assertEqual(resched[0]["date_ist"], "2026-10-12")
        self.assertEqual(resched[0]["superseded_by"], confirmed[0]["event_id"])

    def test_pilot_10_two_quarters_store_build(self):
        incoming = []
        for idx, sym in enumerate(store.PILOT_10):
            for q_tag, d_res, d_pres, d_aud, d_tr in [
                ("Q1 FY27", "2026-07-15", "2026-07-15", "2026-07-16", "2026-07-20"),
                ("Q2 FY27", "2026-10-15", "2026-10-15", "2026-10-16", "2026-10-20"),
            ]:
                incoming.extend(
                    fundamentals_desk_adapter.parse_day_doc(
                        {
                            "date": d_res,
                            "announcements": [
                                {"sym": sym, "subj": "Outcome of Board Meeting", "text": f"{q_tag} unaudited financial results", "time": f"{d_res} 16:10:00", "pdf": f"https://nsearchives.nseindia.com/corporate/{sym}_{q_tag[:2]}_RES.pdf"},
                                {"sym": sym, "subj": "Investor Presentation", "text": f"{q_tag} earnings deck", "time": f"{d_pres} 16:30:00", "pdf": f"https://nsearchives.nseindia.com/corporate/{sym}_{q_tag[:2]}_PRES.pdf"},
                            ],
                        },
                        expected_date=d_res,
                        today="2026-12-29",
                        ingested_at_utc="2026-12-29T00:00:00+00:00",
                    )
                )
                incoming.extend(
                    fundamentals_desk_adapter.parse_day_doc(
                        {
                            "date": d_aud,
                            "announcements": [
                                {"sym": sym, "subj": "Audio Recording", "text": f"Audio recording of {q_tag} earnings call", "time": f"{d_aud} 09:00:00", "pdf": f"https://nsearchives.nseindia.com/corporate/{sym}_{q_tag[:2]}_AUD.pdf"},
                            ],
                        },
                        expected_date=d_aud,
                        today="2026-12-29",
                        ingested_at_utc="2026-12-29T00:00:00+00:00",
                    )
                )
                cc = concalls_adapter.parse_concall_index(
                    {
                        "companies": {
                            sym: [{
                                "date": d_tr,
                                "period": q_tag,
                                "code": f"500{idx:03d}",
                                "file": f"{idx:08d}-1234-1234-1234-{d_tr.replace('-', '')}0000.pdf",
                                "pdf": f"https://www.bseindia.com/xml-data/corpfiling/AttachLive/{idx:08d}-1234-1234-1234-{d_tr.replace('-', '')}0000.pdf",
                                "company": sym,
                            }]
                        }
                    },
                    floor_date="2026-06-01",
                    today="2026-12-29",
                    ingested_at_utc="2026-12-29T00:00:00+00:00",
                )
                incoming.extend(cc["filings"])

        co_doc = master_v2.build_company_master(
            taxonomy=json.loads((ROOT.parent / "data" / "india-taxonomy.json").read_text(encoding="utf-8")),
            listing_dates={"records": {sym: {"series": "EQ", "listingDate": "2010-01-01"} for sym in store.PILOT_10}},
            as_of_date="2026-12-29",
        )
        with tempfile.TemporaryDirectory() as td:
            out = Path(td)
            summary = store.build_store(
                companies_doc=co_doc,
                incoming_filings=incoming,
                source_statuses=[],
                out_dir=out,
                today="2026-12-29",
                only_symbols=set(store.PILOT_10),
            )
            self.assertEqual(summary["companies_with_events"], 10)
            self.assertEqual(summary["total_filings"], 80)  # 10 cos * 2 quarters * 4 disclosures
            self.assertEqual(summary["overdue_events"], 10)  # Q2 FY27 SHP overdue on 2026-12-29
            self.assertEqual(summary["total_events"], 100)  # 80 confirmed + 10 overdue SHP + 10 estimated Q3 FY27 results
            idx_doc = json.loads((out / "events-index.json").read_text(encoding="utf-8"))
            self.assertEqual(idx_doc["overdue_in_index"], 10)
            report = json.loads((out / "pilot-10-report.json").read_text(encoding="utf-8"))
            for row in report["companies"]:
                self.assertEqual(row["filings"], 8)
                self.assertIn("Q2 FY27", row["quarters"])
                self.assertIn("Q1 FY27", row["quarters"])
                self.assertEqual(row["with_time_ist"], 6)  # 3 NSE docs/q * 2q carry IST time; BSE transcript has None

    def test_audit_regressions_dates_periods_classifier_master_and_index(self):
        from adapters import canonical_url_key, infer_period_from_text, valid_date

        # 1990s listing dates & URL normalization
        self.assertEqual(valid_date("1995-02-08"), "1995-02-08")
        self.assertEqual(
            canonical_url_key("https://www.bseindia.com/xml-data/File.PDF#page=2"),
            canonical_url_key("https://bseindia.com/xml-data/File.pdf"),
        )

        # Full month names, Sept, AM/PM, bad time / bad offset never drop valid date or invent IST
        self.assertEqual(parse_ist_datetime("08-October-2026 22:08:10"), ("2026-10-08", "22:08:10", "2026-10-08T22:08:10+05:30"))
        self.assertEqual(parse_ist_datetime("15-Sept-2026 04:05 PM"), ("2026-09-15", "16:05:00", "2026-09-15T16:05:00+05:30"))
        self.assertEqual(parse_ist_datetime("2026-10-08 99:99:99"), ("2026-10-08", None, None))
        self.assertEqual(parse_ist_datetime("2026-10-08T10:00:00+25:00"), ("2026-10-08", None, None))

        # Period inference (FY2026-27 ending year, Month DD YYYY, H1, numeric, unlabelled reporting window)
        self.assertEqual(infer_period_from_text("Results for Q2 FY2026-27", "2026-10-20", category="results"), "Q2 FY27")
        self.assertEqual(infer_period_from_text("Financial results for period ended December 31, 2026", "2027-01-12", category="results"), "Q3 FY27")
        self.assertEqual(infer_period_from_text("Half-year ended September 30, 2026", "2026-11-01", category="results"), "Q2 FY27")
        self.assertEqual(infer_period_from_text("Quarter ended 31.12.2026", "2027-01-15", category="results"), "Q3 FY27")
        self.assertEqual(infer_period_from_text("Outcome of Board Meeting", "2026-10-15", category="results"), "Q2 FY27")

        # Classifier & status hint false-positive guards
        self.assertEqual(classify_event("Closure of Trading Window", "Trading window closed ahead of Q3 results"), ("trading_window", "other"))
        self.assertEqual(classify_event("Change in Directors", "MD & CEO appointed"), ("announcement", "other"))
        self.assertEqual(classify_event("Resignation", "Resignation of MD & CEO"), ("kmp_exit", "risk"))
        self.assertEqual(detect_status_hint("Credit Rating", "ICRA credit rating withdrawn for NCDs"), "confirmed")
        self.assertEqual(detect_status_hint("Financial Results", "Deferred tax asset recognized in Q2"), "confirmed")
        self.assertEqual(detect_status_hint("Corporate Update", "Amended AoA approved by shareholders"), "confirmed")

        # Official nse-symbol-history securities[] schema + .BO BSE code mapping + SME CSV
        with tempfile.TemporaryDirectory() as td:
            sm_csv = Path(td) / "sm.csv"
            sm_csv.write_text(
                "current_symbol,company_name,series,listing_date,isin\n"
                "INFY,Infosys Ltd,EQ,1995-02-08,INE009A01021\n"
                "SMETEST,SME Test Ltd,SM,2026-08-01,INE999Z01011\n",
                encoding="utf-8",
            )
            sm_rows = master_v2._load_security_master_csv(sm_csv)
            doc = master_v2.build_company_master(
                company_master={
                    "companies": [
                        {"symbol": "ITC.NS", "source_symbol": "ITC", "exchange": "XNSE", "isin": "INE154A01025", "company_name": "ITC Ltd"},
                        {"symbol": "500875.BO", "source_symbol": "500875", "exchange": "XBOM", "isin": "INE154A01025", "company_name": "ITC Ltd"},
                        {"symbol": "NEWNAME.NS", "source_symbol": "NEWNAME", "exchange": "XNSE", "isin": "INE111A01011", "company_name": "New Name Ltd"},
                    ]
                },
                security_master_rows=sm_rows,
                symbol_history_doc={
                    "securities": [
                        {"currentSymbol": "NEWNAME", "events": [{"oldSymbol": "OLDNAME", "effectiveDate": "2026-05-01"}]}
                    ]
                },
                as_of_date="2026-12-29",
            )
            by_sym = {c["nse_symbol"]: c for c in doc["companies"]}
            self.assertEqual(by_sym["ITC"]["bse_code"], "500875")
            self.assertEqual(by_sym["INFY"]["listing_date"], "1995-02-08")
            self.assertEqual(by_sym["SMETEST"]["board_type"], "sme")
            self.assertEqual(doc["sme_count"], 1)
            self.assertTrue(any(h["symbol"] == "OLDNAME" for h in by_sym["NEWNAME"]["symbol_history"]))

        # Two distinct BMs in same quarter NOT superseded; unrelated order wins NOT revision-chained
        bm_res = fundamentals_desk_adapter.parse_day_doc(
            {
                "date": "2026-10-10",
                "announcements": [
                    {"sym": "TCS", "subj": "Board Meeting Intimation", "text": "Consider Q2 FY27 financial results", "time": "2026-10-10 10:00:00", "pdf": "https://nsearchives.nseindia.com/corporate/BM1.pdf"},
                ],
            },
            expected_date="2026-10-10", today="2026-12-29", ingested_at_utc="2026-12-29T00:00:00+00:00",
        ) + fundamentals_desk_adapter.parse_day_doc(
            {
                "date": "2026-12-05",
                "announcements": [
                    {"sym": "TCS", "subj": "Board Meeting Intimation", "text": "Consider interim dividend declaration", "time": "2026-12-05 11:00:00", "pdf": "https://nsearchives.nseindia.com/corporate/BM2.pdf"},
                ],
            },
            expected_date="2026-12-05", today="2026-12-29", ingested_at_utc="2026-12-29T00:00:00+00:00",
        )
        _, bm_evs = store.build_company_events("CMP-TCS", bm_res)
        self.assertEqual(len([e for e in bm_evs if e["status"] == "confirmed"]), 2)

        ord_filings = fundamentals_desk_adapter.parse_day_doc(
            {
                "date": "2026-10-10",
                "announcements": [
                    {"sym": "LT", "subj": "Order Win", "text": "Bagged metro rail signaling contract in Mumbai", "time": "2026-10-10 10:00:00", "pdf": "https://nsearchives.nseindia.com/corporate/O1.pdf"},
                ],
            },
            expected_date="2026-10-10", today="2026-12-29", ingested_at_utc="2026-12-29T00:00:00+00:00",
        ) + fundamentals_desk_adapter.parse_day_doc(
            {
                "date": "2026-10-11",
                "announcements": [
                    {"sym": "LT", "subj": "Revised Press Release", "text": "Corrigendum for offshore wind turbine EPC contract in Gujarat", "time": "2026-10-11 10:00:00", "pdf": "https://nsearchives.nseindia.com/corporate/O2.pdf"},
                ],
            },
            expected_date="2026-10-11", today="2026-12-29", ingested_at_utc="2026-12-29T00:00:00+00:00",
        )
        _, ord_evs = store.build_company_events("CMP-LT", ord_filings)
        self.assertEqual(len(ord_evs), 2)

        # events-index prioritization keeps overdue + reacted within tight cap and compacts keys
        base_r = {"company_id": "CMP-X", "type": "results", "type_label": "Financial Results", "group": "results", "group_label": "Results", "status": "confirmed", "date_ist": "2026-07-15", "fiscal_quarter": "Q1 FY27", "is_catalyst": True, "headline": "H" * 220, "assessment": {"label": "Reacted"}}
        base_o = {"company_id": "CMP-X", "type": "results", "type_label": "Financial Results", "group": "results", "group_label": "Results", "status": "overdue", "date_ist": "2026-11-14", "fiscal_quarter": "Q2 FY27", "is_catalyst": True, "headline": "Overdue"}
        base_n = {"company_id": "CMP-X", "type": "other", "type_label": "General", "group": "other", "group_label": "Other", "status": "confirmed", "date_ist": "2026-12-28", "fiscal_quarter": "Q3 FY27", "is_catalyst": False, "headline": "Noise"}
        cands = (
            [store._compact_index_row({**base_r, "event_id": f"R-{i}"}, "TCS", "2026-12-29T00:00:00+00:00") for i in range(5)]
            + [store._compact_index_row({**base_o, "event_id": f"O-{i}"}, "INFY", "2026-12-29T00:00:00+00:00") for i in range(5)]
            + [store._compact_index_row({**base_n, "event_id": f"N-{i}"}, "ITC", "2026-12-29T00:00:00+00:00") for i in range(20)]
        )
        picked, trunc = store._select_prioritized_index(cands, "2026-12-29", max_items=12)
        self.assertTrue(trunc)
        self.assertEqual(len(picked), 12)
        self.assertNotIn("company_id", picked[0])
        self.assertLessEqual(len(next(p for p in picked if p["event_id"] == "R-0")["headline"]), 160)
        self.assertEqual(sum(1 for p in picked if p["status"] == "overdue"), 5)
        self.assertEqual(sum(1 for p in picked if p.get("catalyst_label") == "Reacted"), 5)

    def test_cached_shard_self_heal_and_xbrl_pdf_merge(self):
        with tempfile.TemporaryDirectory() as td:
            prev_sh = Path(td) / "shards"
            prev_sh.mkdir(parents=True)
            (prev_sh / "T.json").write_text(json.dumps({
                "companies": {
                    "TCS": {
                        "filings": [
                            {
                                "id": "FIL-STALE-BM",
                                "adapter": "ekdost_nse_events",
                                "symbol": "TCS",
                                "exchange": "NSE",
                                "category": "board_meeting_notice",
                                "event_group": "results",
                                "headline": "Financial Results/Dividend: To consider and approve the audited financial results of the Company for the period ended December 31, 2026",
                                "summary": "Financial Results/Dividend: To consider and approve the audited financial results of the Company for the period ended December 31, 2026",
                                "url": None,
                                "date_ist": "2027-01-12",
                                "time_ist": None,
                                "disseminated_at_ist": None,
                                "status_hint": "confirmed",
                                "fiscal_quarter": "Q4 FY27",
                            },
                            {
                                "id": "FIL-STALE-RES",
                                "adapter": "fundamentals_desk_announcements",
                                "symbol": "TCS",
                                "exchange": "NSE",
                                "category": "results",
                                "event_group": "results",
                                "headline": "Outcome of Board Meeting",
                                "summary": "Submitted financial results for the period ended September 30, 2026.",
                                "url": "https://nsearchives.nseindia.com/corporate/TCS_Q2.pdf",
                                "date_ist": "2026-10-08",
                                "time_ist": "16:10:00",
                                "disseminated_at_ist": "2026-10-08T16:10:00+05:30",
                                "status_hint": "confirmed",
                                "fiscal_quarter": "Q3 FY27",
                            },
                        ]
                    }
                }
            }), encoding="utf-8")
            loaded = store._load_previous_filings(Path(td))["TCS"]
            self.assertEqual(loaded[0]["category"], "board_meeting_notice")
            self.assertEqual(loaded[0]["fiscal_quarter"], "Q3 FY27")
            self.assertEqual(loaded[1]["fiscal_quarter"], "Q2 FY27")

            xbrl = {
                "id": "FIL-XBRL-Q2",
                "adapter": "nse_xbrl_results",
                "symbol": "TCS",
                "exchange": "NSE",
                "category": "results",
                "event_group": "results",
                "headline": "Q2 FY27 financial results (Consolidated, NSE XBRL)",
                "summary": "Official NSE XBRL financial results for quarter ended 2026-09-30.",
                "url": "https://nsearchives.nseindia.com/corporate/ixbrl/TCS_Q2.html",
                "date_ist": "2026-10-08",
                "time_ist": "22:08:10",
                "disseminated_at_ist": "2026-10-08T22:08:10+05:30",
                "status_hint": "confirmed",
                "fiscal_quarter": "Q2 FY27",
                "meta": {"xbrl_seeded": True},
            }
            _, evs = store.build_company_events("CMP-TCS", [loaded[1], xbrl])
            self.assertEqual(len(evs), 1)
            self.assertEqual(evs[0]["fiscal_quarter"], "Q2 FY27")
            self.assertEqual(evs[0]["time_ist"], "16:10:00")
            self.assertEqual(len(evs[0]["filing_ids"]), 2)

            # Tie-breaker & same-id dedup across category shifts
            stale = dict(loaded[0], category="results")
            fresh = dict(loaded[0], category="board_meeting_notice")
            deduped = store._dedupe_filings([stale, fresh])
            self.assertEqual(len(deduped), 1)
            self.assertEqual(deduped[0]["category"], "board_meeting_notice")


if __name__ == "__main__":
    unittest.main()
