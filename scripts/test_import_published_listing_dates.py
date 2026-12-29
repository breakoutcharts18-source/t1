import datetime as dt
import importlib.util
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("published_listing", Path(__file__).with_name("import_published_listing_dates.py"))
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class PublishedListingDateTests(unittest.TestCase):
    def test_pinned_mit_security_master_maps_listing_dates(self):
        rows = [
            "current_symbol,company_name,series,listing_date,isin",
            "ABC,Alpha Limited,EQ,2020-01-02,INE123A01016",
            "ABC,Alpha Limited,BE,2019-01-02,INE123A01016",
            "FUTURE,Future Limited,EQ,2027-01-01,INE123A01016",
        ]
        for i in range(1000):
            rows.append(f"S{i:04d},Company {i},EQ,2020-01-02,IN{i:010d}")
        payload = mod.build(("\n".join(rows) + "\n").encode(), commit="a" * 40, as_of=dt.date(2026, 12, 24))
        self.assertEqual(payload["schema"], "t1-nse-listing-dates-v1")
        self.assertEqual(payload["source"]["license"], "MIT")
        self.assertEqual(payload["source"]["termsStatus"], "verified")
        self.assertEqual(payload["source"]["commit"], "a" * 40)
        self.assertEqual(payload["count"], 1001)
        self.assertEqual(payload["records"]["ABC"]["listingDate"], "2020-01-02")
        self.assertNotIn("FUTURE", payload["records"])

    def test_unpinned_or_bad_schema_fails_closed(self):
        with self.assertRaisesRegex(ValueError, "Pinned source commit"):
            mod.build(b"bad", commit="main")
        with self.assertRaisesRegex(ValueError, "schema mismatch"):
            mod.build(b"symbol,listing_date\nABC,2020-01-01\n", commit="a" * 40)


if __name__ == "__main__":
    unittest.main()
