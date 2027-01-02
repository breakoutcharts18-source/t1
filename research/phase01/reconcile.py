"""Read existing full Bhavcopy CSVs. Never write into the price cache or interpolate a close."""
from datetime import datetime
import re
import sys
from common import ROOT, OUT, MARKET, IST, barpath, digest, now, read, save, trusted_file
import audit
import numpy as np
sys.path.append(str(ROOT/"scripts"))
from prepare_eod import read_csv


def copies():
    files={}
    for folder in [MARKET/"bhav", OUT/"inputs/bhav"]:
        for p in folder.glob("sec_bhavdata_full_????????.csv"):
            if not trusted_file(p,folder) or p.stat().st_size>8*1024**2:
                continue
            match=re.fullmatch(r"sec_bhavdata_full_(\d{8})\.csv",p.name)
            if not match:
                continue
            d=datetime.strptime(match[1],"%d%m%Y").date().isoformat()
            if d in files and digest(p)!=digest(files[d]):
                raise ValueError("Conflicting Bhavcopy files for "+d)
            files[d]=p
    return files


def run(manifest=None, reference_run=None):
    m=manifest or audit.inventory()
    files=copies()
    refs={}
    report={"id":m["id"],"at":now(),"sessions":{},"status":"no local full Bhavcopy available",
            "basis":"Same-date Yahoo daily vs raw EQ. Differences flag scale or data issues. Near-close LTP is indicative only."}
    if reference_run is not None:
        report["reference_run"]=reference_run
    for day in sorted(files)[-5:]:
        p=files[day]
        result={"sha256":digest(p)}
        report["sessions"][day]=result
        try:
            refs[day]=read_csv(p.read_bytes(),day)
            result["eq_rows"]=len(refs[day])
        except ValueError:
            result["rejected"]=True
            report["status"]="unusable reference"
    if refs:
        report["status"]="comparison only"
        symbols={r["symbol"] for r in m["bars"] if r["tf"]=="1d" and not r["index"]}
        daily={day:[] for day in refs}
        bars={day:[] for day in refs}
        mismatches={day:[] for day in refs}
        quotes=read(OUT/"observations.json",{})
        for r in m["bars"]:
            sym=r["symbol"]
            if r["index"] or r["tf"]!="1d":
                continue
            try:
                d=audit.candles(barpath(sym,"1d"))
                ix=d.index.strftime("%Y-%m-%d")
                if ix.duplicated().any():
                    continue
            except Exception:
                continue
            for day,ref in refs.items():
                b=ref.get(sym)
                if b is None or day not in ix:
                    continue
                values=d.loc[ix==day].iloc[0].values
                if np.isfinite(values).all() and min(values[:4])>0:
                    daily[day].append(abs(values[3]/b[4]-1)*10000)
                    bars[day].append(max(abs(values[:4]/np.array(b[1:5])-1))*10000)
                    if bars[day][-1]>50:
                        mismatches[day].append(sym)
        for day,ref in refs.items():
            a=daily[day]
            missing=sorted(symbols-set(ref))
            report["sessions"][day].update(compared=len(a),close_over_50bps=int(sum(x>50 for x in a)),
                absent_from_eq=len(missing),absent_examples=missing[:12],
                matched_eq_without_usable_bar=len(symbols)-len(missing)-len(a),
                ohlc_over_50bps_examples=mismatches[day][:12],
                ohlc_over_50bps=int(sum(x>50 for x in bars[day])),
                median_abs_close_bps=round(float(np.median(a)),3) if a else None)
            for provider in ["t1","spark"]:
                errors=[]
                for sym,q in quotes.get(provider,{}).items():
                    stamp=datetime.fromtimestamp(q[6],IST)
                    if sym in ref and stamp.date().isoformat()==day and 925<=stamp.hour*60+stamp.minute<=930:
                        errors.append(abs(q[0]/ref[sym][4]-1)*10000)
                report["sessions"][day][provider+"_near_close"]={
                    "n":len(errors),"median_abs_bps":round(float(np.median(errors)),3) if errors else None}
    save(OUT/"reconciliation.json",report)
    print("Bhavcopy:",report["status"])
    return report
