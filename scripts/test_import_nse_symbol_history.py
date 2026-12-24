import unittest
from import_nse_symbol_history import build_payload

def master(isin,symbol="NEW",listing="2000-01-01"):
    return {"isin":isin,"current_symbol":symbol,"series":"EQ","listing_date":listing,"company_name":"Example Ltd","source":"NSE_EQUITY_L"}
def event(isin,old,new,day):
    return {"isin":isin,"old_symbol":old,"new_symbol":new,"effective_date":day,"company_name":"Example Ltd","source":"NSE_SYMBOL_CHANGE"}

class SymbolHistoryImportTests(unittest.TestCase):
    def build(self,events,masters,**kw):
        return build_payload(events,masters,commit="a"*40,as_of_date="2026-12-20",symbol_history_sha256="b"*64,security_master_sha256="c"*64,**kw)
    def test_imports_valid_contiguous_chain_and_ignores_unkeyed_events(self):
        rows=[event("INE000A01011","OLD","MID","2010-01-01"),event("INE000A01011","MID","NEW","2015-01-01"),{"isin":"","old_symbol":"BOND1","new_symbol":"BOND2","effective_date":"2019-01-01","source":"NSE_SYMBOL_CHANGE"}]
        p=self.build(rows,[master("INE000A01011")])
        self.assertEqual(p["coverage"]["securities"],1)
        self.assertEqual(p["coverage"]["events"],2)
        self.assertEqual(p["coverage"]["excludedMissingIsinRows"],1)
        self.assertEqual(p["securities"][0]["events"][0]["oldSymbol"],"OLD")
        self.assertNotIn("terminal_salvage_rate",p["securities"][0])
    def test_rejects_entire_chain_when_event_predates_nse_listing(self):
        rows=[event("INE000A01011","OLD","MID","1999-01-01"),event("INE000A01011","MID","NEW","2015-01-01")]
        p=self.build(rows,[master("INE000A01011",listing="2000-01-01")])
        with self.assertRaisesRegex(ValueError,"No validated"):
            self.build(rows,[master("INE000A01011",listing="2000-01-01")])
    def test_ignores_delisting_master_rows_without_verified_listing_date(self):
        rows=[event("INE000A01011","OLD","NEW","2010-01-01")]
        m=master("INE000A01011");m.update({"listing_date":"","source":"REGULATORY_DELISTING","delisting_date":"2020-01-01"})
        with self.assertRaisesRegex(ValueError,"No validated"):
            self.build(rows,[m])
    def test_rejects_chain_discontinuity(self):
        rows=[event("INE000A01011","OLD","MID","2010-01-01"),event("INE000A01011","WRONG","NEW","2015-01-01")]
        p=build_payload(rows,[master("INE000A01011")],commit="a"*40,as_of_date="2026-12-20",symbol_history_sha256="b"*64,security_master_sha256="c"*64)
        self.assertEqual(p["coverage"]["excludedIsinChains"],1)
    def test_rejects_final_symbol_mismatch(self):
        rows=[event("INE000A01011","OLD","NOTNEW","2010-01-01")]
        p=build_payload(rows,[master("INE000A01011")],commit="a"*40,as_of_date="2026-12-20",symbol_history_sha256="b"*64,security_master_sha256="c"*64)
        self.assertEqual(p["coverage"]["excludedIsinChains"],1)
    def test_rejects_duplicate_same_date_events(self):
        rows=[event("INE000A01011","OLD","MID","2010-01-01"),event("INE000A01011","MID","NEW","2010-01-01")]
        p=build_payload(rows,[master("INE000A01011")],commit="a"*40,as_of_date="2026-12-20",symbol_history_sha256="b"*64,security_master_sha256="c"*64)
        self.assertEqual(p["coverage"]["excludedIsinChains"],1)
    def test_does_not_import_unverified_delisting_fields(self):
        rows=[event("INE000A01011","OLD","NEW","2010-01-01")]
        m=master("INE000A01011");m.update({"delisting_date":"2020-01-01","delisting_reason":"UNVERIFIED","terminal_salvage_rate":"0"})
        p=build_payload(rows,[m],commit="a"*40,as_of_date="2026-12-20",symbol_history_sha256="b"*64,security_master_sha256="c"*64)
        self.assertNotIn("delisting_date",p["securities"][0])
        self.assertNotIn("delisting_reason",p["securities"][0])
        self.assertNotIn("terminal_salvage_rate",p["securities"][0])

if __name__=="__main__":
    unittest.main()
