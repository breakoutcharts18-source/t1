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
 def test_window(self):
  s="Date,Symbol,Security Name,Client Name,Buy / Sell,Quantity Traded,Trade Price / Wght. Avg. Price\n01-JAN-2025,ABC,ABC Ltd,F,BUY,1000,10\n"
  self.assertEqual(M.parse_csv(s,"NSE","BLOCK","2026-01-01","2026-12-31"),[])
 def test_bad_schema(self):
  with self.assertRaises(ValueError):M.parse_csv("date,symbol\n2026-12-21,ABC","NSE","BULK","2026-01-01","2026-12-31")
if __name__=="__main__":unittest.main()
