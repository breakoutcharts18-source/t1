import importlib.util, unittest
from pathlib import Path
spec=importlib.util.spec_from_file_location("ownership_archive",Path(__file__).with_name("refresh_ownership_history.py"))
M=importlib.util.module_from_spec(spec);spec.loader.exec_module(M)

class T(unittest.TestCase):
 def test_archive_parse_and_validation(self):
  csv="ticker,period,promoter_pct,fii_pct,dii_pct,public_pct,pledge_pct\nABC,2026-09-30,50,10,5,50,2\nBAD,2026-10-01,50,10,5,50,2\n"
  rows=M.parse_archive(csv)
  self.assertIn("ABC",rows)
  self.assertNotIn("BAD",rows)
 def test_rejects_bad_schema(self):
  with self.assertRaises(ValueError): M.parse_archive("symbol,quarter\nABC,2026-09-30")
 def test_official_precedence_and_archive_history(self):
  primary={"h":{"ABC":[["2026-09-30",40,12,8,40,None,None,None,"2026-10-20",None]]}}
  archive={"ABC":{"2026-09-30":["2026-09-30",41,11,7,59,None,None,1],
                  "2026-06-30":["2026-06-30",42,10,6,58,None,None,1]}}
  result=M.merge(primary,archive,"2026-12-22T00:00:00+00:00")
  self.assertEqual(result["h"]["ABC"][0][1],40)
  self.assertEqual(len(result["h"]["ABC"]),2)
  self.assertEqual(result["ownership_archive"]["historical_rows_added"],1)
  self.assertIn("filing_index_url",result["ownership_archive"]["symbol_filing_indexes"]["ABC"])
 def test_rejects_inconsistent_promoter_public(self):
  csv="ticker,period,promoter_pct,fii_pct,dii_pct,public_pct,pledge_pct\nABC,2026-09-30,50,10,5,20,2\n"
  with self.assertRaises(ValueError): M.parse_archive(csv)

if __name__=="__main__":unittest.main()
