#!/usr/bin/env python3
"""Unit tests for scripts/build_extra_charts.py."""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_extra_charts as bec  # noqa: E402


class TestBuildExtraCharts(unittest.TestCase):
    def test_verified_listing_requires_recent_date_and_current_short_history(self):
        import datetime as dt
        dates = [(dt.date(2025, 1, 1) + dt.timedelta(days=i)).isoformat() for i in range(300)]
        bars = [[d] for d in dates]
        recent = {"listingDate": dates[-273]}
        fields = bec.listing_fields
        self.assertTrue(fields(recent, dates, bars[-273:])["newListing"])
        self.assertFalse(fields({"listingDate": dates[-274]}, dates, bars[-2:])["newListing"])
        self.assertFalse(fields(recent, dates, bars[-274:])["newListing"])
        self.assertFalse(fields(recent, dates, bars[-3:-1])["newListing"])
        self.assertFalse(fields({}, dates, bars[-1:])["newListing"])
        self.assertFalse(fields({"listingDate": "2030-04-01"}, dates, bars[-1:])["newListing"])

    def test_builds_new_listing_and_skips_radar_symbols(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            bhav = root / "bhav"
            bhav.mkdir()
            (bhav / "index.json").write_text(
                json.dumps({"dates": ["2026-12-23", "2026-12-24"]}),
                encoding="utf-8",
            )
            header = "SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, CLOSE_PRICE, TTL_TRD_QNTY\n"
            (bhav / "sec_bhavdata_full_23122026.csv").write_text(
                header
                + "RELIANCE, EQ, 23-Dec-2026, 1200, 1200, 1220, 1195, 1210, 100000\n"
                + "INCRDFIN, EQ, 23-Dec-2026, 130, 132, 145, 130, 142, 500000\n"
                + "ACETEC, SM, 23-Dec-2026, 100, 101, 105, 99, 104, 10000\n",
                encoding="utf-8",
            )
            (bhav / "sec_bhavdata_full_24122026.csv").write_text(
                header
                + "RELIANCE, EQ, 24-Dec-2026, 1210, 1210, 1230, 1205, 1225, 120000\n"
                + "INCRDFIN, EQ, 24-Dec-2026, 142, 143, 150, 141, 147.99, 4083913\n"
                + "ACETEC, SM, 24-Dec-2026, 104, 104, 108, 102, 105.65, 57600\n"
                + "UNLISTEDSM, SM, 24-Dec-2026, 50, 50, 55, 49, 52, 500\n",
                encoding="utf-8",
            )
            radar = root / "radar.json"
            radar.write_text(json.dumps({"latest": "2026-12-24", "metrics": [{"symbol": "RELIANCE"}]}), encoding="utf-8")
            deals = root / "live-deals.json"
            deals.write_text(json.dumps({"rows": [{"symbol": "ACETEC"}, {"symbol": "BSE:500001"}]}), encoding="utf-8")
            out = root / "out"
            (root / "data").mkdir()
            (root / "data/listing-dates.json").write_text(json.dumps({"records": {
                "INCRDFIN": {"companyName": "InCred Holdings Limited", "listingDate": "2026-12-23"}
            }}), encoding="utf-8")
            idx = bec.build(root, radar, out, deals_path=deals)

            self.assertEqual(idx["latest"], "2026-12-24")
            self.assertEqual(idx["count"], 2)
            self.assertNotIn("RELIANCE", idx["symbols"])
            self.assertNotIn("UNLISTEDSM", idx["symbols"])
            self.assertIn("INCRDFIN", idx["symbols"])
            self.assertIn("ACETEC", idx["symbols"])

            inc = idx["symbols"]["INCRDFIN"]
            self.assertEqual(inc["n"], 2)
            self.assertTrue(inc["newListing"])
            self.assertEqual(inc["name"], "InCred Holdings Limited")
            self.assertEqual(inc["eqSessions"], 2)
            self.assertFalse(idx["symbols"]["ACETEC"]["newListing"])
            self.assertEqual(inc["first"], "2026-12-23")
            self.assertEqual(inc["last"], "2026-12-24")
            self.assertAlmostEqual(inc["close"], 147.99, places=2)
            self.assertAlmostEqual(inc["chg"], 4.22, places=2)
            self.assertEqual(inc["series"], "EQ")

            bars = json.loads((out / "extra-charts" / "INCRDFIN.json").read_text(encoding="utf-8"))
            self.assertEqual(len(bars), 2)
            self.assertEqual(bars[-1][4], 147.99)


if __name__ == "__main__":
    unittest.main()
