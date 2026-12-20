"""Offline ingestion validation: no network or publication."""
import datetime as dt
import unittest
from nse_ingest import rows

class TestRows(unittest.TestCase):
    def setUp(self):
        self.today=dt.date(2026,12,14)
        self.row={'symbol':'TEST','date':'2026-12-11','open':100,'high':105,'low':98,'close':103,'volume':'1,000'}
    def wrap(self,*rows):
        import json
        return {'content':[{'type':'text','text':json.dumps(list(rows))}]}
    def test_valid(self):
        self.assertEqual(rows(self.wrap(self.row,self.row),'TEST',self.today),[['2026-12-11',100,105,98,103,1000]])
    def test_invalid(self):
        for update in ({'high':99},{'date':'2026-12-15'},{'date':'bad'},{'symbol':'OTHER'}):
            with self.assertRaises(ValueError): rows(self.wrap(dict(self.row,**update)),'TEST',self.today)
    def test_conflict(self):
        with self.assertRaises(ValueError): rows(self.wrap(self.row,dict(self.row,close=104)),'TEST',self.today)
    def test_error(self):
        with self.assertRaises(ValueError): rows({'isError':True},'TEST',self.today)
if __name__=='__main__': unittest.main()
