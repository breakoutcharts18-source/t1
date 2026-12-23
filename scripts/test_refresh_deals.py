import importlib.util,unittest
from pathlib import Path
spec=importlib.util.spec_from_file_location("refresh_deals",Path(__file__).with_name("refresh_deals.py"))
M=importlib.util.module_from_spec(spec);spec.loader.exec_module(M)
class T(unittest.TestCase):
 def test_exchange_response_host_allowlists(self):
  self.assertTrue(M._allowed_response_url("https://www.nseindia.com/api/x",M.NSE_HOSTS))
  self.assertTrue(M._allowed_response_url("https://api.bseindia.com/api/x",M.BSE_HOSTS))
  self.assertFalse(M._allowed_response_url("https://evil.example/api/x",M.NSE_HOSTS))
  self.assertFalse(M._allowed_response_url("http://www.nseindia.com/api/x",M.NSE_HOSTS))
  self.assertFalse(M._allowed_response_url("https://www.nseindia.com/api/x#fragment",M.NSE_HOSTS))
 def test_parse(self):
  s="Date,Symbol,Security Name,Client Name,Buy / Sell,Quantity Traded,Trade Price / Wght. Avg. Price,Remarks\n21-DEC-2026,ABC,ABC Ltd,Sample Fund,BUY,100000,125.50,-\n"
  r=M.parse_csv(s,"NSE","BULK","2026-12-01","2026-12-31")
  self.assertEqual(len(r),1);self.assertEqual(r[0]["side"],"buy");self.assertAlmostEqual(r[0]["valueCr"],1.255)
  self.assertEqual(r[0]["classification"],"Unclassified disclosed client")
 def test_bse_daily_parser(self):
  rows=M.parse_bse_rows([{"Security Id":"ABC","Security Name":"ABC Ltd","Client Name":"Fund A","Buy/Sell":"BUY","Quantity":"100000","Price":"125.50","Deal Date":"23/12/2026"}],"BULK","2026-12-23")
  self.assertEqual(len(rows),1)
  self.assertEqual(rows[0]["exchange"],"BSE")
  self.assertAlmostEqual(rows[0]["valueCr"],1.255)
  self.assertEqual(rows[0]["date"],"2026-12-23")
 def test_bse_api_numeric_code_is_explicitly_exchange_scoped(self):
  payload={"Table":[{"ScripCode":"500325","ScripName":"ABC Ltd","ClientName":"Fund A","BuySell":"BUY","Quantity":"100000","Price":"125.50","DealDate":"23/12/2026"}]}
  records=M._bse_records(payload)
  rows=M.parse_bse_rows(records,"BULK","2026-12-23")
  self.assertEqual(len(rows),1)
  self.assertEqual(rows[0]["symbol"],"BSE:500325")
  self.assertEqual(rows[0]["bseScripCode"],"500325")
 def test_bse_empty_api_table_is_valid(self):
  self.assertEqual(M._bse_records({"Table":[]}),[])
 def test_bse_actual_production_schema(self):
  row={"DEAL_DATE":"2026-12-16T00:00:00","SCRIP_CODE":"500325","scripname":"ABC Ltd",
   "CLIENT_NAME":"Fund A","TRANSACTION_TYPE":"BUY","QUANTITY":"100000","PRICE":"125.50"}
  records=M._bse_records({"Table":[row]})
  parsed=M.parse_bse_rows(records,"BULK","2026-12-23","2026-12-16","2026-12-23",require_date=True)
  self.assertEqual(len(parsed),1)
  self.assertEqual(parsed[0]["date"],"2026-12-16")
  self.assertEqual(parsed[0]["symbol"],"BSE:500325")
  self.assertEqual(parsed[0]["bseScripCode"],"500325")
  self.assertEqual(parsed[0]["side"],"buy")
  self.assertAlmostEqual(parsed[0]["valueCr"],1.255)

 def test_bse_rejects_unknown_envelope(self):
  self.assertIsNone(M._bse_records({"unexpected":[]}))
 def test_bse_rejects_unknown_row_fields(self):
  self.assertEqual(M.parse_bse_rows([{"foo":"bar"}],"BLOCK","2026-12-22"),[])
 def test_bse_api_requires_reported_trade_date(self):
  rows=M.parse_bse_rows([{"ScripCode":"500325","ClientName":"Fund A","BuySell":"BUY","Quantity":"1000","Price":"125.50"}],
   "BULK","2026-12-23","2026-12-16","2026-12-23",require_date=True)
  self.assertEqual(rows,[])
 def test_window(self):
  s="Date,Symbol,Security Name,Client Name,Buy / Sell,Quantity Traded,Trade Price / Wght. Avg. Price\n01-JAN-2025,ABC,ABC Ltd,F,BUY,1000,10\n"
  self.assertEqual(M.parse_csv(s,"NSE","BLOCK","2026-01-01","2026-12-31"),[])
 def test_bad_schema(self):
  with self.assertRaises(ValueError):M.parse_csv("date,symbol\n2026-12-21,ABC","NSE","BULK","2026-01-01","2026-12-31")
if __name__=="__main__":unittest.main()
