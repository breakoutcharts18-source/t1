import importlib.util, json, tempfile, unittest
from pathlib import Path

SPEC=importlib.util.spec_from_file_location("annual_eps",Path(__file__).with_name("import_annual_eps_history.py"))
M=importlib.util.module_from_spec(SPEC);SPEC.loader.exec_module(M)
COMMIT=M.SOURCE_COMMIT

class AnnualEpsImporterTests(unittest.TestCase):
    def write(self,path,eps,flagged=None,standalone=None):
        payload={"s":path.stem,"name":path.stem,"years":[2023,2024,2025,2026],
            "b":{"consolidated":{"k":{"eps":eps},"o":flagged or []},
                 "standalone":{"k":{"eps":standalone or [5,6,7,8]},"o":[]}}}
        path.write_text(json.dumps(payload))

    def test_uses_latest_consecutive_unflagged_consolidated_eps_pair(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/"AAA.json";self.write(p,[10,12,15,18],[2026])
            r=M.extract_record(p,COMMIT,2026)
            self.assertEqual(r["basis"],"consolidated")
            self.assertEqual(r["year"],2025)
            self.assertEqual(r["priorYear"],2024)
            self.assertEqual(r["growthPct"],25.0)
            self.assertEqual(r["flaggedYearsInBasis"],1)
            self.assertIn(COMMIT,r["sourceUrl"])

    def test_falls_back_to_standalone_and_respects_fiscal_asof(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/"BBB.json";self.write(p,[None,None,15,18],[],[5,6,7,8])
            r=M.extract_record(p,COMMIT,2024)
            self.assertEqual(r["basis"],"standalone")
            self.assertEqual(r["year"],2024)
            self.assertEqual(r["growthPct"],20.0)

    def test_build_requires_large_enough_source_and_records_attribution(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            for i in range(1000):
                p=root/f"S{i:04d}.json";self.write(p,[10,12,15,18])
            out=M.build(root,COMMIT,"2026-12-24")
            self.assertEqual(out["schema"],"t1-annual-eps-history-v1")
            self.assertEqual(out["count"],1000)
            self.assertEqual(out["source"]["license"],"CC BY 4.0")
            self.assertEqual(out["asOfFinancialYear"],2026)

    def test_rejects_unreviewed_commit(self):
        with tempfile.TemporaryDirectory() as d:
            with self.assertRaisesRegex(ValueError,"reviewed, pinned"):
                M.build(Path(d), "a"*40, "2026-12-24")

if __name__=="__main__":
    unittest.main()
