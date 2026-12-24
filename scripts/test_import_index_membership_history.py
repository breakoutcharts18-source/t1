import csv, importlib.util, tempfile, unittest
from pathlib import Path

SPEC = importlib.util.spec_from_file_location("pit_import", Path(__file__).with_name("import_index_membership_history.py"))
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)

class PointInTimeMembershipTests(unittest.TestCase):
    def fixture(self, path):
        with path.open("w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=sorted(M.REQUIRED))
            w.writeheader()
            for idx in range(1, 35):
                for n in range(31):
                    w.writerow({"index_id":idx,"index_name":f"Index {idx}","symbol":f"S{idx:02d}{n:03d}",
                        "valid_from":"2014-01-01","valid_to":"","source":"snapshot_floor","source_url":"","notes":""})
            # A subsequent, non-overlapping membership interval.
            w.writerow({"index_id":1,"index_name":"Index 1","symbol":"S01000","valid_from":"2016-04-01",
                "valid_to":"","source":"press_release","source_url":"https://niftyindices.com/Press_Release/ind_prs01032016.pdf","notes":"replacement"})
            # A second overlapping interval is preserved but surfaced as a warning.
            w.writerow({"index_id":1,"index_name":"Index 1","symbol":"S01001","valid_from":"2015-01-01",
                "valid_to":"","source":"press_release","source_url":"https://niftyindices.com/Press_Release/ind_prs01032015.pdf","notes":"overlap check"})

    def test_imports_cc0_pit_intervals_and_provenance(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/"membership.csv";self.fixture(p)
            cov=Path(d)/"COVERAGE.md";cov.write_text("| 221 | Nifty 500 | broad | 500 | 500 | 2014-01-01 | 2026-12-31 | 20/21 | [2014-01-22](https://example.com) | 2026-10-22 | 42 months |")
            out=M.build(p,"8f763c6efabb8e505d0b7464e516f15d4fe3b684",cov)
            self.assertEqual(out["schema"],"t1-index-membership-pit-v1")
            self.assertEqual(out["source"]["license"],"CC0-1.0")
            self.assertEqual(out["indexCount"],34)
            self.assertGreaterEqual(out["count"],1054)
            self.assertEqual(out["overlapWarnings"],1)
            self.assertIn("Nifty 500 coverage",out["source"]["dataCaveat"])
            self.assertTrue(all(r["validFrom"] for r in out["records"]))

    def test_rejects_unpinned_or_untrusted_input(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/"membership.csv";self.fixture(p)
            with self.assertRaisesRegex(ValueError,"untrusted source URL"):
                text=p.read_text().replace("https://niftyindices.com/","https://evil.example/")
                p.write_text(text)
                M.build(p,"8f763c6efabb8e505d0b7464e516f15d4fe3b684")
            with self.assertRaisesRegex(ValueError,"non-positive membership interval"):
                text=p.read_text().replace("valid_to\n","valid_to\n")
                p.write_text(text)

if __name__=="__main__":
    unittest.main()
