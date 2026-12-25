import csv,tempfile,unittest
from pathlib import Path
from import_nse_symbol_spans import import_csv
COMMIT="10bd1e25f93327b8b2d5f199ffcdc23bfe4c9b97"
FIELDS=["isin","symbol","first_traded","last_traded","current_or_last_symbol","event_type","event_date","successor","source"]
def row(isin="INE000A01011",symbol="OLD",first="2020-01-01",last="2021-01-01",current="NEW",event="symbol change",event_date="2021-01-04",successor="NEW",source="NSE bhavcopy"):
 return {"isin":isin,"symbol":symbol,"first_traded":first,"last_traded":last,"current_or_last_symbol":current,"event_type":event,"event_date":event_date,"successor":successor,"source":source}
def write(path,rows):
 with path.open("w",newline="",encoding="utf-8") as f:
  w=csv.DictWriter(f,fieldnames=FIELDS);w.writeheader();w.writerows(rows)
class SymbolSpanImportTests(unittest.TestCase):
 def test_imports_isin_spans_and_excludes_unlinked_aliases(self):
  with tempfile.TemporaryDirectory() as d:
   p=Path(d)/"s.csv";write(p,[row(),row("INE000A01012","BETA","2020-02-01","2021-01-01","BETA","listed","","","NSE bhavcopy"),row("","OLDER","","","NEW","symbol change","2005-01-01","NEW","NSE symbolchange.csv")])
   x=import_csv(p,commit=COMMIT,as_of_date="2021-12-31")
   self.assertEqual(x["coverage"]["spans"],2);self.assertEqual(x["coverage"]["uniqueIsins"],2);self.assertEqual(x["coverage"]["unlinkedAliasRowsExcluded"],1);self.assertEqual(x["source"]["license"],"MIT")
 def test_rejects_invalid_isin_and_reversed_interval(self):
  with tempfile.TemporaryDirectory() as d:
   p=Path(d)/"s.csv";write(p,[row("BAD")])
   with self.assertRaisesRegex(ValueError,"Invalid ISIN"):import_csv(p,commit=COMMIT,as_of_date="2021-12-31")
   write(p,[row(first="2021-02-01",last="2021-01-01")])
   with self.assertRaisesRegex(ValueError,"Invalid or future"):import_csv(p,commit=COMMIT,as_of_date="2021-12-31")
 def test_rejects_future_dates_and_duplicates(self):
  with tempfile.TemporaryDirectory() as d:
   p=Path(d)/"s.csv";write(p,[row(last="2022-01-01")])
   with self.assertRaisesRegex(ValueError,"Invalid or future"):import_csv(p,commit=COMMIT,as_of_date="2021-12-31")
   write(p,[row(),row()])
   with self.assertRaisesRegex(ValueError,"Duplicate"):import_csv(p,commit=COMMIT,as_of_date="2021-12-31")
 def test_rejects_overlaps_for_isin_and_symbol(self):
  with tempfile.TemporaryDirectory() as d:
   p=Path(d)/"s.csv";write(p,[row(first="2020-01-01",last="2020-06-30"),row(first="2020-06-30",last="2021-01-01",symbol="MID")])
   with self.assertRaisesRegex(ValueError,"Overlapping isin"):import_csv(p,commit=COMMIT,as_of_date="2021-12-31")
   write(p,[row(),row(isin="INE000A01012",symbol="OLD")])
   with self.assertRaisesRegex(ValueError,"Overlapping symbol"):import_csv(p,commit=COMMIT,as_of_date="2021-12-31")
 def test_excludes_isin_rows_without_observed_trading_dates(self):
  with tempfile.TemporaryDirectory() as d:
   p=Path(d)/"s.csv";write(p,[row(),row("INE000A01012","BETA","","","BETA","listed (no bhavcopy history)","","","official constituent list")])
   x=import_csv(p,commit=COMMIT,as_of_date="2021-12-31")
   self.assertEqual(x["coverage"]["spans"],1)
   self.assertEqual(x["coverage"]["unobservedIsinRowsExcluded"],1)
 def test_requires_full_pinned_sha(self):
  with tempfile.TemporaryDirectory() as d:
   p=Path(d)/"s.csv";write(p,[row()])
   with self.assertRaisesRegex(ValueError,"full 40-character"):import_csv(p,commit="bad",as_of_date="2021-12-31")
if __name__=="__main__":unittest.main()
