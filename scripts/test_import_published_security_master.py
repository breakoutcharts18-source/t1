import datetime as dt
import importlib.util
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("published_security", Path(__file__).with_name("import_published_security_master.py"))
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class PublishedSecurityMasterTests(unittest.TestCase):
    def test_active_equities_are_imported_with_pinned_provenance(self):
        rows = ["current_symbol,company_name,series,isin,is_active,listing_date"]
        for i in range(1000):
            rows.append(f"S{i:04d},Company {i},EQ,IN{i:010d},1,2020-01-02")
        rows.extend([
            "ABC,Alpha Limited,BE,INE123A01016,1,2019-01-02",
            "ABC,Alpha Limited,EQ,INE123A01016,1,2020-01-02",
            "FUTURE,Future Limited,EQ,INE999A01010,1,2027-01-01",
            "OLD,Old Limited,EQ,INE999A01010,0,2010-01-01",
        ])
        payload = mod.build(("\n".join(rows) + "\n").encode(), commit="b" * 40, as_of="2026-12-20")
        self.assertEqual(payload["schema"], "t1-nse-security-master-v1")
        self.assertEqual(payload["asOf"], "2026-12-20")
        self.assertEqual(payload["source"]["license"], "MIT")
        self.assertEqual(payload["source"]["commit"], "b" * 40)
        self.assertEqual(payload["count"], 1001)
        abc = next(x for x in payload["securities"] if x["symbol"] == "ABC")
        self.assertEqual(abc["series"], "EQ")
        self.assertEqual(abc["instrumentType"], 0)
        self.assertNotIn("FUTURE", {x["symbol"] for x in payload["securities"]})

    def test_missing_pin_or_schema_fails_closed(self):
        with self.assertRaisesRegex(ValueError, "Pinned GitHub source commit"):
            mod.build(b"bad", commit="main", as_of="2026-12-20")
        with self.assertRaisesRegex(ValueError, "schema mismatch"):
            mod.build(b"symbol,isin\nABC,INE123A01016\n", commit="b" * 40, as_of="2026-12-20")


if __name__ == "__main__":
    unittest.main()
