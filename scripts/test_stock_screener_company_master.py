import csv
import io
import unittest

from sync_stock_screener_company_master import build_payload, REQUIRED


def make_csv(count=2001):
    output = io.StringIO()
    writer = csv.DictWriter(output, fieldnames=REQUIRED)
    writer.writeheader()
    for i in range(count):
        writer.writerow({
            "Symbol": f"TEST{i}.NS", "Exchange": "XNSE",
            "Industry (Sector)": "Technology", "Subgroup (Theme)": "Software",
            "Sub-industry": "IT Services", "Source Symbol": f"TEST{i}",
            "Match Type": "primary_local", "ISIN": "INE123456789",
            "Company Name": f"Test {i}", "Primary Company Name": f"Test {i} Limited",
        })
    return output.getvalue().encode()


class CompanyMasterTests(unittest.TestCase):
    def test_builds_provenance_and_company_rows(self):
        payload = build_payload(make_csv(), source_revision="a" * 40)
        self.assertEqual(payload["schema"], "t1-company-master-v1")
        self.assertEqual(payload["count"], 2001)
        self.assertEqual(payload["source"]["revision"], "a" * 40)
        self.assertIn("/blob/" + "a" * 40 + "/data/india-deep.csv", payload["source"]["url"])
        self.assertIn("/blob/" + "a" * 40 + "/LICENSE", payload["source"]["license_url"])
        self.assertEqual(payload["source"]["data_rights_status"], "not_independently_verified")
        self.assertEqual(payload["companies"][0]["isin"], "INE123456789")
        self.assertEqual(payload["companies"][0]["sector"], "Technology")

    def test_rejects_duplicate_symbols(self):
        raw = make_csv(2001).decode()
        lines = raw.splitlines()
        lines[-1] = lines[1]
        with self.assertRaisesRegex(ValueError, "Duplicate company symbol"):
            build_payload(("\n".join(lines) + "\n").encode(), source_revision="a" * 40)

    def test_rejects_unexpected_exchange(self):
        raw = make_csv(2001).decode().replace(",XNSE,", ",NASDAQ,", 1)
        with self.assertRaisesRegex(ValueError, "Unexpected India exchange"):
            build_payload(raw.encode(), source_revision="a" * 40)

    def test_rejects_incomplete_or_small_source(self):
        with self.assertRaisesRegex(ValueError, "missing required columns"):
            build_payload(b"Symbol,Company Name\nABC,ABC Ltd\n", source_revision="a" * 40)
        with self.assertRaisesRegex(ValueError, "unexpectedly small"):
            build_payload(make_csv(2), source_revision="a" * 40)


if __name__ == "__main__":
    unittest.main()
