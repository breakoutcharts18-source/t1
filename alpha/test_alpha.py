"""Synthetic tests only. No network access required."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import duckdb
from archive import fetch
from quality import accept, guard, inspect
from study import events, interval, payoff, summarize

PROTOCOL=json.loads(Path(__file__).with_name('protocol.json').read_text())


class QualityTests(unittest.TestCase):
    def test_atomic(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            manifest={'revision':'v1','provider_updated':'2020'}
            report=dict(session_counts={'2020-01-01':1000},membership_dates=1,action_rows=3,identity_rows=2)
            accept(root,manifest,report)
            old=(root/'accepted.json').read_bytes()
            with self.assertRaises(ValueError):
                accept(root,dict(manifest,revision='v2'),dict(report,session_counts={}))
            with self.assertRaises(ValueError):
                accept(root,dict(manifest,revision='v3'),dict(report,identity_rows=1))
            self.assertEqual(old,(root/'accepted.json').read_bytes())

    def test_drop(self):
        with self.assertRaises(ValueError):
            guard({'d':1000},{'d':900})

    def test_corrupt_download(self):
        import io
        with tempfile.TemporaryDirectory() as tmp:
            with patch("archive.time.sleep"), patch('archive.urllib.request.urlopen',side_effect=lambda *a,**k: io.BytesIO(b'abc')):
                with self.assertRaisesRegex(ValueError,'Integrity failure'):
                    fetch(Path(tmp),'a'*40,dict(size=3,rfilename='test',lfs={'sha256':'0'*64}))
            self.assertFalse(list(Path(tmp).iterdir()))

    def test_ohlc_integrity(self):
        for invalid in ['high=0','adj_close=99','volume=0','open=NULL','adj_factor_cumulative=0']:
            with duckdb.connect() as c:
                c.execute("""create table prices as select 'EQ' series,date '2015-01-05' as date,
                  'X' symbol,'INE000' isin,12 high,9 low,11 open,10 AS close,10 adj_close,1 adj_factor_cumulative,1 volume""")
                c.execute('update prices set '+invalid)
                with self.assertRaisesRegex(ValueError,'OHLCV'):
                    inspect(c)

    def test_duplicate(self):
        with duckdb.connect() as c:
            c.execute("""create table prices as select 'EQ' series,date '2015-01-05' as date,
              'X' symbol,'INE000' isin,12 high,9 low,11 open,10 AS close,10 adj_close,1 adj_factor_cumulative,1 volume
              from range(2)""")
            with self.assertRaisesRegex(ValueError,'Duplicate'):
                inspect(c)


class ResearchTests(unittest.TestCase):
    def test_timing(self):
        with duckdb.connect() as c:
            c.execute("""create table eq as select date '2013-01-01'+i::int as date,
                symbol,'INE'||symbol isin, 100+i*0.1 adj_close, 100+i*0.1 open,
                101+i*0.1 high,99+i*0.1 low,1 adj_factor_cumulative
                from range(90) t(i) cross join (values ('A'),('B'),('C')) s(symbol);
                insert into eq select date, symbol, 'X'||i, adj_close, open, high, low, adj_factor_cumulative from eq cross join range(500) t(i) where symbol='C';
                create table membership as select distinct symbol,isin,date as rebalance_date
                from eq where date=date '2013-01-01'+70 and symbol!='C';
                delete from eq where symbol='B' and date=date '2013-01-01'+21""")
            rows=events(c,PROTOCOL)
            self.assertEqual(len(rows),2)
            for row in rows:
                self.assertEqual(row[2],'INEA')
                self.assertAlmostEqual(float(row[3]),107.1)
                self.assertAlmostEqual(float(row[4]),108)
            c.execute("delete from eq where symbol='A' and date>date '2013-01-01'+71")
            changed=events(c,PROTOCOL)
            self.assertEqual([r[:4] for r in rows],[r[:4] for r in changed])
            self.assertTrue(all(r[4] is None for r in changed))
            with self.assertRaisesRegex(ValueError,'Holdout'):
                events(c,dict(PROTOCOL,cutoff_exclusive='2026-01-01'))

    def test_costs_and_locks(self):
        self.assertEqual(payoff(None,101,None,True,25),(0,0,'missed'))
        self.assertEqual(payoff(99,101,True,False,25),(-1,0,'unresolved'))
        self.assertLess(payoff(100,110,True,True,50)[0],payoff(100,110,True,True,25)[0])
        self.assertAlmostEqual(payoff(100,100,True,True,0)[0],0)

    def test_pairing_and_uncertainty(self):
        self.assertEqual(interval([0]*10),[0,0])
        rows=[(i,s,'test',100,101,True,True) for i in range(12) for s in ('tight','control')]
        self.assertEqual(summarize(rows,25,5)['decision'],'insufficient')
        with self.assertRaisesRegex(ValueError,'Unmatched'):
            summarize(rows[:-1],25,5)


if __name__=='__main__':
    unittest.main()
