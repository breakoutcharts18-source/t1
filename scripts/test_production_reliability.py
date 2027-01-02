import datetime as dt
import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
sys.path.insert(0, str(SCRIPTS))

import bhavcopy_fallback as bf
import production_data_audit as pda


class ProductionReliabilityPythonTests(unittest.TestCase):
    def test_bhavcopy_allows_isolated_ex_date_mismatch_and_blocks_systemic(self):
        rows = [",".join(bf.COLUMNS)]
        for i in range(1200):
            rows.append(f"S{i:04d},EQ,28-Dec-2026,10,10,11,9,10,10,10,100,0.01,10,80,80")
        prior_bytes = "\n".join(rows).replace("28-Dec-2026", "24-Dec-2026").encode()
        # Isolated 2:1 split on S0000: PREV_CLOSE=5 vs prior close=10
        split_rows = list(rows)
        split_rows[1] = "S0000,EQ,28-Dec-2026,5,5,5.5,4.5,5,5,5,200,0.01,10,160,80"
        count, matched, mismatched = bf.verify("\n".join(split_rows).encode(), "2026-12-28", prior_bytes, "2026-12-24")
        self.assertEqual(count, 1200)
        self.assertEqual(matched, 1199)
        self.assertEqual(mismatched, ["S0000"])
        # Systemic tampering (>2%) must still fail closed
        tampered = "\n".join(rows).replace(",10,10,11,9,10,", ",12,10,11,9,10,").encode()
        with self.assertRaisesRegex(ValueError, "Previous close differs"):
            bf.verify(tampered, "2026-12-28", prior_bytes, "2026-12-24")

    def test_bhavcopy_sessions_respect_2027_holidays(self):
        exp, prev = bf.sessions(dt.datetime(2027, 1, 26, 16, 30, tzinfo=dt.timezone(dt.timedelta(hours=5, minutes=30))))
        self.assertEqual(exp, "2027-01-25")
        self.assertEqual(prev, "2027-01-22")
        self.assertEqual(bf.missing_sessions("2027-01-25", "2027-01-27", set()), ["2027-01-27"])

    def test_production_data_audit_flags_stale_live_and_intraday(self):
        with tempfile.TemporaryDirectory() as tmp:
            site = Path(tmp)
            (site / "data").mkdir()
            (site / "eod").mkdir()
            (site / "data" / "live-quotes.json").write_text(json.dumps({
                "schema": "t1-live-quotes-v1",
                "sessionDate": "2026-12-28",
                "lastObservationAt": "2026-12-28T05:22:15Z",
                "outcome": "published",
                "quotes": {"RELIANCE": [1300]},
            }), encoding="utf-8")
            (site / "data" / "intraday.json").write_text(json.dumps({
                "schema": "t1-intraday-v1",
                "date": "2026-12-31",
                "previous": "2026-12-30",
                "universe": 224,
                "levels": {"RELIANCE": {}},
                "rows": {"RELIANCE": {}},
                "fetchedAt": "2026-12-31T15:43:08Z",
            }), encoding="utf-8")
            items = {"eod_radar": {"latest": "2027-01-01"}}
            pda._audit_live_and_intraday(site, dt.datetime(2027, 1, 2, 1, 0, tzinfo=dt.timezone.utc), items)
            self.assertEqual(items["live_quotes"]["status"], "stale")
            self.assertEqual(items["intraday_scans"]["status"], "stale")

    def test_nse_ingest_raises_clear_retirement_error(self):
        spec = importlib.util.spec_from_file_location("nse_ingest_test", SCRIPTS / "nse_ingest.py")
        mod = importlib.util.module_from_spec(spec)
        with self.assertRaisesRegex(RuntimeError, "Legacy NSE MCP ingestion is retired"):
            spec.loader.exec_module(mod)

    def test_market_lab_swing_no_double_gst_on_dp(self):
        text = (ROOT / "local-companion" / "market-lab" / "lab" / "swing.py").read_text(encoding="utf-8")
        self.assertIn("gst = 0.18 * (brok + txn + sebi)", text)
        self.assertNotIn("gst = 0.18 * (brok + txn + sebi + dp)", text)

    def test_market_lab_app_prefers_previous_close(self):
        text = (ROOT / "local-companion" / "market-lab" / "app.py").read_text(encoding="utf-8")
        self.assertIn('m.get("previousClose") or m.get("chartPreviousClose")', text)

    def test_market_lab_app_security_headers_and_symbol_guards(self):
        text = (ROOT / "local-companion" / "market-lab" / "app.py").read_text(encoding="utf-8")
        self.assertIn('X-Content-Type-Options', text)
        self.assertIn('X-Frame-Options', text)
        self.assertIn('.lower().split(":")[0]', text)
        self.assertGreaterEqual(text.count('"invalid symbol"'), 6)

    def test_fetch_live_yahoo_honest_delay_and_fail_flag(self):
        import io
        from contextlib import redirect_stderr
        import fetch_live_yahoo as fly
        snap = fly.merge_snapshots(
            None, {}, {}, requested_count=2, failed_batches=2, total_batches=2
        )
        self.assertEqual(snap["delayedMinutes"], "delayed")
        self.assertIn("delayCaveat", snap)
        src = (ROOT / "scripts" / "fetch_live_yahoo.py").read_text(encoding="utf-8")
        self.assertIn("--fail-on-provider-error", src)
        self.assertIn("WARN: failed to load NSE calendar", src)

    def test_workflows_hardened_for_v2(self):
        lq = (ROOT / ".github" / "workflows" / "live-quotes.yml").read_text(encoding="utf-8")
        self.assertIn("--fail-on-provider-error", lq)
        self.assertNotIn("x-access-token:${{ github.token }}", lq)
        self.assertNotIn('if [[ "${{ github.event_name }}"', lq)
        np = (ROOT / ".github" / "workflows" / "nse-pages.yml").read_text(encoding="utf-8")
        self.assertIn("--live-quotes /tmp/t1-live-quotes.json", np)
        self.assertIn("--intraday /tmp/t1-intraday.json", np)
        self.assertIn("refusing to reset archive", np)


if __name__ == "__main__":
    unittest.main()
