import importlib.util,unittest
from pathlib import Path
spec=importlib.util.spec_from_file_location("refresh_deals",Path(__file__).with_name("refresh_deals.py"))
M=importlib.util.module_from_spec(spec);spec.loader.exec_module(M)
class T(unittest.TestCase):
 def test_parse(self):
  s="Date,Symbol,Security Name,Client Name,Buy / Sell,Quantity Traded,Trade Price / Wght. Avg. Price,Remarks\n21-DEC-2026,ABC,ABC Ltd,Sample Fund,BUY,100000,125.50,-\n"
  r=M.parse_csv(s,"NSE","BULK","2026-12-01","2026-12-31")
  self.assertEqual(len(r),1);self.assertEqual(r[0]["side"],"buy");self.assertAlmostEqual(r[0]["valueCr"],1.255)
  self.assertEqual(r[0]["classification"],"Unclassified disclosed client")
 def test_bse_daily_parser(self):
  rows=M.parse_bse_rows([{"Security Id":"ABC","Security Name":"ABC Ltd","Client Name":"Fund A","Buy/Sell":"BUY","Quantity":"100000","Price":"125.50"}],"BULK","2026-12-22")
  self.assertEqual(len(rows),1)
  self.assertEqual(rows[0]["exchange"],"BSE")
  self.assertAlmostEqual(rows[0]["valueCr"],1.255)
 def test_bse_numeric_security_code_is_not_mislabelled_as_nse_symbol(self):
  rows=M.parse_bse_rows([{"Security Code":"500325","Security Name":"ABC Ltd","Client Name":"Fund A","Buy/Sell":"BUY","Quantity":"100000","Price":"125.50"}],"BULK","2026-12-22")
  self.assertEqual(rows,[])
 def test_bse_rejects_unknown_schema(self):
  self.assertEqual(M.parse_bse_rows([{"foo":"bar"}],"BLOCK","2026-12-22"),[])
 def test_window(self):
  s="Date,Symbol,Security Name,Client Name,Buy / Sell,Quantity Traded,Trade Price / Wght. Avg. Price\n01-JAN-2025,ABC,ABC Ltd,F,BUY,1000,10\n"
  self.assertEqual(M.parse_csv(s,"NSE","BLOCK","2026-01-01","2026-12-31"),[])
 def test_bad_schema(self):
  with self.assertRaises(ValueError):M.parse_csv("date,symbol\n2026-12-21,ABC","NSE","BULK","2026-01-01","2026-12-31")
if __name__=="__main__":unittest.main()
