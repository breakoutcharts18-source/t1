"""Small deterministic, offline fixtures. Nothing touches the owner's cache."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from datetime import datetime
from common import HERE, ROOT, IST, read
import audit
import baseline
import catalog
import reconcile
import alpha_technical
import control
import execution
import pandas as pd
import numpy as np


def prices():
    i=np.arange(320)
    c=np.minimum(100+i*.2,160.)
    c[300:]=164.
    h=c+1
    h[300]=168.
    v=np.full(320,100000.)
    v[300]=200000.
    return pd.DataFrame(dict(open=c-.5,high=h,low=c-1,close=c,volume=v),
                        index=pd.bdate_range("2021-01-04",periods=320,tz=IST))


class Research(unittest.TestCase):
    def test_registry(self):
        self.assertEqual(catalog.registry(),read(HERE/"registry.json"))
        self.assertEqual(39,len(catalog.registry()["market_lab_strategies"]))

    def test_missing_duplicate_and_invalid_bar(self):
        d=prices().iloc[:74].copy()
        d.index=pd.date_range("2023-05-02 09:15",periods=74,freq="5min",tz=IST)
        d.iloc[10,1]=1.
        d=pd.concat([d,d.iloc[-1:]])
        r=audit.inspect_one(d,"5m",False,datetime.now(IST))
        self.assertEqual((r["missing_buckets"],r["duplicates"],r["invalid"]),(1,1,1))
        self.assertFalse(r["structure_ok"])

    def test_count_events_variants_and_paths(self):
        d=pd.DataFrame(dict(sym=["AX"]*4,strat=["S","S","S","C"],side=[1]*4,
                            ts=[10]*4,trend=["D","I","I","D"],**{k:[0]*4 for k in audit.MODES}))
        x=audit.count_trades(d,"5m")
        self.assertEqual((x["distinct_entry_events"],x["strategy_entries"],x["variant_keys"],
                          x["hypothetical_paths"],x["duplicate_keys"]),(1,2,3,24,1))
        self.assertIsNone(x["cash_portfolio_fills"])

    def test_independent_market_lab_replay(self):
        from lab import swing
        d=prices()
        f=swing.features(d,pd.DataFrame({"c":[], "sma200":[], "roc63":[]}))
        sig,st=swing.s_breakout20(f)
        self.assertTrue(sig[300])
        i=301
        j,px=swing.follow(f,i,st[i-1],"rr3_40")
        entry=d.open.iloc[i]
        gross=100*(px/entry-1)
        risk=100*(entry-st[i-1])/entry
        net=gross-100*swing.COST
        row=pd.Series(dict(strat="20-day breakout",exit="rr3_40",d_in=d.index[i].date(),
                      d_out=d.index[j].date(),days=j-i+1,risk=risk,gross=gross,net=net,R=net/risk))
        self.assertEqual(audit.replay_swing(row,d)["status"],"censored")
        row["exit"]="time5"
        row["days"]=5
        row["d_out"]=d.index[i+4].date()
        self.assertEqual(audit.replay_swing(row,d)["status"],"match")
        row["net"]+=2
        self.assertEqual(audit.replay_swing(row,d)["status"],"mismatch")

    def test_market_lab_vcp_does_not_require_t1_clv(self):
        from lab import swing
        d=prices()
        f=swing.features(d,pd.DataFrame({"c":[], "sma200":[], "roc63":[]}))
        self.assertTrue(swing.s_vcp(f)[0][300])
        bars=[[d.index[i].date().isoformat(),*b] for i,b in enumerate(d.values.tolist())]
        with baseline.engine() as call:
            call(type="market",series={"TEST":bars})
            t=call(type="daily",sym="TEST",bars=bars)
            self.assertNotIn(("vcp",bars[300][0]),[(x[0],x[1]) for x in t["events"]])
            bars[300][2]=164.1
            t=call(type="daily",sym="TEST",bars=bars)
            self.assertIn(("vcp",bars[300][0]),[(x[0],x[1]) for x in t["events"]])

    def test_3bo_volume_ratio_divergence(self):
        import three_patti
        a=[[d.date().isoformat(),100,101,99,100,100] for d in prices().index]
        for k in range(-4,0):
            a[k][1:]=[101 if k==-4 else 108,109,100 if k==-4 else 107,108,400 if k==-4 else 95]
        a[-1][-1]=199
        self.assertFalse(three_patti.inspect(a)["match"])
        with baseline.engine() as call:
            rows=call(type="market",series={"TEST":a})
            self.assertTrue(any(x["d"]==a[-1][0] for x in rows))

    def test_holdout_and_gap_reset(self):
        df=prices().iloc[:4].copy()
        df.index=pd.DatetimeIndex(["2023-12-26","2023-12-28","2023-12-29","2024-01-01"],tz=IST)
        idx={"2023-12-26":0,"2023-12-28":2,"2023-12-29":3,"2024-01-01":4}
        parts=list(baseline.segments(df,idx,{"2023-12-29"}))
        self.assertEqual([len(x) for x in parts],[1,1,1])
        self.assertEqual(execution.screen_window(parts[0],0)["status"],"censored")

    def test_cash_costs_and_capacity(self):
        self.assertAlmostEqual(execution.charges(100000,100000),237.8212)
        self.assertAlmostEqual(execution.charges(100000,100000,True),82.6812)
        t=dict(entryDay="2023-02-02",exitDay="2023-02-02",entry=100,stop=95,rs=91,px=110,
               turnover=1e8,entry_locked=False,market=True,status="complete")
        book,_=execution.cash_book([dict(t,sym=str(i)) for i in range(11)])
        self.assertEqual(book["entered"],10)
        self.assertEqual(book["rejected"]["slots_or_duplicate"],1)

    def test_alpha_picker_on_as_of_bars(self):
        import daily_picker
        a=[[d.date().isoformat(),*x,10.,None] for d,x in zip(prices().index,prices().values.tolist())]
        a=a[:285]
        inputs=dict(sessions=[r[0] for r in a],series={"TEST":a},latest=a[-1][0])
        result=daily_picker._compute_technicals(inputs,{})
        self.assertTrue(result["ok"])
        self.assertLessEqual(len(result["tech_picks"]),5)

    def test_read_only_alpha_prefix(self):
        import daily_picker
        with tempfile.TemporaryDirectory() as tmp:
            folder=Path(tmp)
            p=folder/"sec_bhavdata_full_01032023.csv"
            header="SYMBOL,SERIES,DATE1,PREV_CLOSE,OPEN_PRICE,HIGH_PRICE,LOW_PRICE,LAST_PRICE,CLOSE_PRICE,AVG_PRICE,TTL_TRD_QNTY,TURNOVER_LACS,NO_OF_TRADES,DELIV_QTY,DELIV_PER"
            rows=[f"T{i},EQ,01-Mar-2023,100,100,103,98,101,101,101,100000,105,150,50000,50" for i in range(1000)]
            p.write_text("\n".join([header,*rows]),encoding="utf-8")
            (folder/"sec_bhavdata_full_02032023.csv").write_text("must never read")
            with patch.object(alpha_technical,"MARKET",folder):
                result=daily_picker.load_public_market(alpha_technical.AsOf([p]))
            self.assertEqual(result["sessions"],["2023-03-01"])
            self.assertEqual(len(reconcile.read_csv(p.read_bytes(),"2023-03-01")),1000)
            with self.assertRaises(ValueError):
                reconcile.read_csv(p.read_bytes(),"2023-03-02")

    def test_intraday_gap_difference(self):
        t=pd.Timestamp("2023-03-02 09:30",tz=IST)
        d=pd.DataFrame([[100,101,99,100],[90,94,89,92]],columns=["open","high","low","close"],
                       index=[t,t+pd.Timedelta(minutes=5)])
        row=pd.Series(dict(ts=t.timestamp(),entry=100,side=1,risk_pct=5,rr2=-1))
        result=audit.replay_intra(row,d,"5m")
        self.assertEqual(result["status"],"match")
        self.assertEqual(result["gap_aware_rr2"],-2)

    def test_private_fixture_cache_and_export(self):
        import common
        import zipfile
        with tempfile.TemporaryDirectory() as tmp:
            data=Path(tmp).resolve()/"data"
            out=data.parent/"output"
            p=data/"bars/1d/ABC.pkl"
            p.parent.mkdir(parents=True)
            prices().to_pickle(p)
            original=p.read_bytes()
            (data/"secrets.json").write_text("never include")
            with (patch.object(audit,"DATA",data),patch.object(common,"DATA",data),
                  patch.object(audit,"OUT",out),patch.object(control,"OUT",out),
                  patch.object(baseline,"OUT",out),patch.object(audit,"MARKET",data.parent/"no-market"),
                  patch.object(reconcile,"MARKET",data.parent/"no-market"),patch.object(reconcile,"OUT",out)):
                baseline.run()
                m=read(out/"manifest.json")
                self.assertEqual(m["files"],1)
                self.assertGreater(len(read(out/"baseline.json")["metrics"]),2)
                (out/"extra.log").write_text("never include")
                control.export()
                with zipfile.ZipFile(out/"T1-evidence.zip") as z:
                    self.assertEqual(set(z.namelist()),{"manifest.json","validation.json","baseline.json","run.json"})
                self.assertEqual(original,p.read_bytes())
                prices().iloc[:310].to_pickle(p)
                self.assertNotEqual(audit.inventory()["id"],m["id"])
                control.export()
                with zipfile.ZipFile(out/"T1-evidence.zip") as z:
                    self.assertNotIn("baseline.json",z.namelist())


if __name__=="__main__":
    unittest.main(verbosity=2)
