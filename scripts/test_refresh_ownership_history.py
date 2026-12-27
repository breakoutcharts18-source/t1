import importlib.util, unittest, urllib.request
from pathlib import Path
spec=importlib.util.spec_from_file_location("ownership_archive",Path(__file__).with_name("refresh_ownership_history.py"))
M=importlib.util.module_from_spec(spec);spec.loader.exec_module(M)

class T(unittest.TestCase):
 def test_archive_source_allowlist_and_redirect_guard(self):
  self.assertTrue(M._safe_archive_url(M.CSV_URL))
  self.assertFalse(M._safe_archive_url("https://raw.githubusercontent.com/attacker/repo/main/file.csv"))
  handler=M.NoRedirect()
  req=urllib.request.Request(M.CSV_URL)
  self.assertIsNone(handler.redirect_request(req,None,302,"Found",{},"https://evil.example/archive.csv"))
 def test_archive_parse_and_validation(self):
  csv="ticker,period,filing_date,submission_date,promoter_pct,fii_pct,dii_pct,public_pct,noninst_pct,total_shares,taxonomy,source_filename\nABC,2026-09,13-OCT-2026,14-OCT-2026,50,10,5,50,35,1000,x,SHP_12345_WEB.xml\nBAD,2026-10,13-OCT-2026,,50,10,5,50,35,1000,x,SHP_12346_WEB.xml\n"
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
  self.assertEqual(result["ownership_archive"]["license"],"CC0-1.0")
  self.assertEqual(result["ownership_archive"]["code_license"],"MIT")
  self.assertIn("filing_index_url",result["ownership_archive"]["symbol_filing_indexes"]["ABC"])
 def test_legacy_csv_row_is_normalized_before_archive_merge(self):
  raw="2026-09-30,6.18,53.97,23.67,16.18,,,,2026-10-19,18.41,https://nsearchives.nseindia.com/corporate/xbrl/SHP_1741965_19102026071436_WEB.xml"
  primary={"h":{"360ONE":[[raw,None,None,None,None,None,None,None,None,None,None],
    ["2026-09-30",6.18,53.97,23.67,16.18,None,None,None,"2026-10-19",18.41,
     "https://nsearchives.nseindia.com/corporate/xbrl/SHP_1741965_19102026071436_WEB.xml"]]}}
  result=M.merge(primary,{}, "2026-12-22T00:00:00+00:00")
  rows=result["h"]["360ONE"]
  self.assertEqual(len(rows),1)
  self.assertEqual(rows[0][0],"2026-09-30")
  self.assertEqual(rows[0][1:5],[6.18,53.97,23.67,16.18])
  self.assertEqual(rows[0][8:10],["2026-10-19",18.41])
  self.assertIn("SHP_1741965_19102026071436_WEB.xml",rows[0][10])

 def test_merge_rejects_future_periods_and_impossible_filings(self):
  def row(qe, filed):
   return [qe,50,10,5,35,None,None,None,filed,None,""]
  past=row("2026-09-30","2026-10-19")
  future=row("2026-12-31","2026-12-02")
  premature=row("2026-06-30","2026-06-03")
  late=row("2026-09-30","2027-01-01")
  archive={"SHERA":{r[0]:r for r in (future,past,premature)},"FOODLINK":{future[0]:future},
           "LATE":{late[0]:late}}
  result=M.merge({"h":{"ABC":[future,late,premature]}},archive,"2026-12-26T00:00:00+00:00")
  self.assertEqual(result["h"],{"SHERA":[past]})
  self.assertEqual(result["holdings_qe"],"2026-09-30")
  self.assertEqual(result["ownership_archive"]["historical_rows_added"],1)
 def test_rejects_inconsistent_promoter_public(self):
  csv="ticker,period,promoter_pct,fii_pct,dii_pct,public_pct,noninst_pct\nABC,2026-09,50,10,5,20,95\n"
  with self.assertRaises(ValueError): M.parse_archive(csv)

if __name__=="__main__":unittest.main()
