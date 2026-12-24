import importlib.util
import unittest
from datetime import date
from pathlib import Path

SPEC = importlib.util.spec_from_file_location("listing_dates", Path(__file__).with_name("refresh_nse_listing_dates.py"))
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)

class ListingDateTests(unittest.TestCase):
    def test_parse_official_nse_equity_master(self):
        rows = ["SYMBOL,NAME OF COMPANY,SERIES,DATE OF LISTING,PAID UP VALUE,MARKET LOT,ISIN NUMBER,FACE VALUE"]
        for i in range(1001):
            symbol = f"TEST{i:04d}"
            rows.append(f"{symbol},Test Company {i},EQ,06-OCT-2008,5,1,INE144J01027,5")
        rows.append("TEST0000,Test Company 0,BE,01-JAN-1999,5,1,INE144J01027,5")
        payload = M.parse_listing_master("\n".join(rows).encode(), as_of=date(2026, 12, 24))
        self.assertEqual(payload["schema"], "t1-nse-listing-dates-v1")
        self.assertEqual(payload["count"], 1001)
        self.assertEqual(payload["records"]["TEST0000"]["listingDate"], "2008-10-06")
        self.assertEqual(payload["records"]["TEST0000"]["series"], "EQ")
        self.assertIn("not necessarily original IPO date", payload["source"]["dateMeaning"])
        self.assertEqual(payload["source"]["provider"], "NSE India")
        self.assertEqual(payload["records"]["TEST0000"]["isin"], "INE144J01027")

    def test_session_prime_failure_does_not_block_allowlisted_archive_download(self):
        class Response:
            status_code = 200
            url = M.URLS[0]
            content = b"verified-csv"
            headers = {}
            def raise_for_status(self):
                return None

        class Session:
            def __init__(self):
                self.headers = {}
                self.calls = []
            def get(self, url, **kwargs):
                self.calls.append((url, kwargs))
                if url in M.PRIME_URLS:
                    raise M.requests.RequestException("cookie-prime page unavailable")
                return Response()

        session = Session()
        raw, source = M.download_listing_master(session)
        self.assertEqual(raw, b"verified-csv")
        self.assertEqual(source, M.URLS[0])
        self.assertEqual(session.calls[0][0], "https://nsewebsite-staging.nseindia.com")
        self.assertTrue(session.calls[0][1]["allow_redirects"])
        self.assertEqual(session.calls[1][0], "https://www.nseindia.com/")
        self.assertTrue(session.calls[1][1]["allow_redirects"])
        self.assertEqual(session.calls[2][0], M.URLS[0])
        self.assertFalse(session.calls[2][1]["allow_redirects"])

    def test_rejects_missing_schema_and_future_dates(self):
        with self.assertRaisesRegex(ValueError, "missing columns"):
            M.parse_listing_master(b"SYMBOL,SERIES\nABC,EQ")
        rows = ["SYMBOL,NAME OF COMPANY,SERIES,DATE OF LISTING,ISIN NUMBER"]
        for i in range(1001):
            rows.append(f"TEST{i:04d},Test,EQ,01-JAN-2027,INE144J01027")
        with self.assertRaisesRegex(ValueError, "unexpectedly small"):
            M.parse_listing_master("\n".join(rows).encode(), as_of=date(2026, 12, 24))

if __name__ == "__main__":
    unittest.main()
