"""Offline, pinned event studies and separate execution scenarios. Never optimise."""
from collections import Counter, defaultdict
import json
import subprocess
from contextlib import contextmanager
from common import (ROOT, HERE, OUT, CUTOFF, IST, barpath, digest, key, now, read, save, trusted_file)
import audit
import alpha_technical
import pandas as pd
from execution import NOTIONAL, Summary, cash_book, price_path, screen_window


@contextmanager
def engine():
    with subprocess.Popen(["node","--max-old-space-size=448",str(HERE/"adapters.cjs")], cwd=ROOT,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8") as proc:
        def call(**args):
            proc.stdin.write(json.dumps(args, separators=(",",":"), allow_nan=False)+"\n")
            proc.stdin.flush()
            line = proc.stdout.readline()
            if not line:
                raise RuntimeError("Pinned strategy adapter failed")
            return json.loads(line)
        try:
            yield call
        finally:
            proc.stdin.close()
            proc.wait(timeout=10)


def segments(df, calendar_index, actions):
    """A gap ends the prior observation window. Do not delete pre-gap trades."""
    part, prev, last = [], -2, None
    for stamp, o,h,l,c,v in df.itertuples(index=True, name=None):
        d = stamp.date().isoformat()
        if d >= CUTOFF:
            break
        i = calendar_index.get(d)
        if (i is None or i != prev+1 or v<=0 or d in actions or
                (last and (abs(c/last-1)>.35 or abs(o/last-1)>.35))):
            if part:
                yield part
            part=[]
        if i is not None and v>0:
            part.append([d,o,h,l,c,v])
            prev, last=i,c
    if part:
        yield part


def prepare(m, v, dates, actions):
    idx = {d:i for i,d in enumerate(dates)}
    series, intraday, rejected = {}, {}, Counter()
    total=0
    for r in m["bars"]:
        s,tf = r["symbol"],r["tf"]
        if r["index"] or tf not in ("1d","5m"):
            continue
        rec=v["reports"][tf+"/"+s]
        if not rec["structure_ok"] or rec["coverage_flags"]:
            rejected["quarantined_files"]+=1
            continue
        if rec["first"]>=CUTOFF:
            rejected["sealed_files"]+=1
            continue
        if tf=="5m":
            intraday[s]=r
            continue
        df=audit.candles(barpath(s,tf))
        for n,bars in enumerate(segments(df,idx,actions.get(s,set()))):
            if len(bars)<30:
                rejected["short_segments"]+=1
                continue
            total+=len(bars)
            if total>800_000:
                raise ValueError("Daily sample exceeds the bounded baseline memory budget")
            series[f"{s}@{n}"]=bars
    return series, intraday, rejected


def liquidity(series):
    # Membership chosen at each signal close, never using the final day's turnover.
    pool = defaultdict(list)
    for name,bars in series.items():
        tv = pd.Series([b[4]*b[5] for b in bars]).rolling(20).median()
        for i in range(219,len(bars)):
            pool[bars[i][0]].append((tv.iloc[i],name))
    return {d:{s:turn for turn,s in sorted(xs,key=lambda t:(-t[0],t[1]))[:260]} for d,xs in pool.items()}


def intraday_study(call, sym, bars, dates, record, out, book, counts):
    d = audit.candles(barpath(sym,"5m"))
    d = d[d.index < pd.Timestamp(CUTOFF,tz=IST)]
    sessions={}
    for stamp,o,h,l,c,v in d.itertuples(index=True,name=None):
        day=stamp.date().isoformat()
        if day in dates and bars[0][0] <= day <= bars[-1][0]:
            sessions.setdefault(day,[]).append([stamp.hour*60+stamp.minute,o,h,l,c,v])
    if not sessions:
        return
    p=out/("five-"+key([sym,bars[0][0],record["sha256"]])+".json")
    if not p.exists():
        save(p,call(type="five",bars=bars,dates=dates,sessions=list(sessions.items())))
    for day,result in read(p):
        counts["five_"+result["status"]]+=1
        for mode,hit in result["hits"].items():
            counts[mode+"_hits"]+=1
            if mode!="bull":
                continue
            # One full bar for data/decision latency. Flat at the 15:10 open.
            tape={b[0]:b for b in sessions[day]}
            fill=hit["t"]+5
            if fill>=910:
                status={"status":"too_late"}
            elif (any(t not in tape or tape[t][5]<=0 for t in range(555,911,5))
                  or any(tape[t][2]==tape[t][3] for t in (fill,910))):
                status={"status":"unresolved"}
            else:
                e=tape[fill][1]
                q=int(NOTIONAL/e)
                status=(dict(status="complete",net_pct=100*price_path(e,tape[910][1],q,True)/(e*q))
                        if q else {"status":"size"})
            book["bull_5m_time_overlay"].add(status)


def alpha_study(call, cache):
    base=OUT/"inputs/alpha"
    files=[f for f in sorted(base.glob("????-??-??.json")) if f.stem<CUTOFF and trusted_file(f,base)]
    if not files:
        return {"status":"blocked","reason":"No dated pre-cutoff ALPHA snapshots with contemporaneous picks, weather and charts"}
    if sum(f.stat().st_size for f in files)>64*1024**2:
        raise ValueError("ALPHA snapshot pack exceeds 64 MiB")
    packs=[read(f) for f in files]
    if any(f.stem!=p["radar"]["latest"] for f,p in zip(files,packs)):
        raise ValueError("Archive filename/session mismatch")
    data=call(type="alpha",packs=packs)
    save(cache/"alpha-ledger.json",data)
    return dict(status="native paper replay only", sessions=len(files),inputs=key([digest(f) for f in files]),
                buys=sum(e["side"]=="BUY" for e in data["events"]),sells=sum(e["side"]=="SELL" for e in data["events"]),
                pending=data["pending"],open=data["open"],profitability=None)


def run():
    m=audit.inventory()
    v=audit.validate(m)
    actions,action_id=audit.actions()
    dates=[d for d in v["calendar"] if d<CUTOFF]
    cache=OUT/"runs"/key([m["id"],action_id,dates])
    cache.mkdir(parents=True,exist_ok=True)
    series, intra, counts=prepare(m,v,dates,actions)
    top=liquidity(series)
    book=defaultdict(Summary)
    signals=Counter()
    candidates=[]
    with engine() as call, (cache/"events.part").open("w",encoding="utf-8") as out:
        matches=defaultdict(list)
        for x in call(type="market",series=series):
            matches[x["sym"]].append(x)
        for num,(name,bars) in enumerate(series.items()):
            sym=name.split("@")[0]
            path=cache/(key(name)+".json")
            if not path.exists():
                save(path,call(type="daily",sym=sym,bars=bars))
            raw=read(path)
            bydate={b[0]:i for i,b in enumerate(bars)}

            def event(rule, d, **meta):
                i=bydate[d]
                row=screen_window(bars,i)
                book[rule].add(row)
                out.write(json.dumps(dict(kind="screen",symbol=sym,date=d,rule=rule,
                                          **meta,**row),allow_nan=False)+"\n")

            for x in matches[name]:
                event("3BO",x["d"],level=x["level"],rs=x["rs"])
                if x["pro"]:
                    event("3BO.Pro",x["d"],level=x["level"],rs=x["rs"])
            for i,b in enumerate(bars):
                d=b[0]
                if name not in top.get(d,{}):
                    continue
                event("market.all_eligible",d)
                if b[4]>bars[i-63][4]:
                    event("momentum.63_positive",d)
                if b[4]>max(r[2] for r in bars[i-20:i]):
                    event("breakout.20",d)
            for rule,d,stop,pivot in raw["events"]:
                if name in top.get(d,{}):
                    signals[rule]+=1
                    event("swing."+rule,d,stop=stop,pivot=pivot)
            for t in raw["trades"]:
                d=t["d"]
                if name not in top.get(d,{}):
                    continue
                ie,j=bydate[t["entryDay"]],bydate[t["exitDay"]]
                e=t["entry"]
                t.update(sym=sym,entry_locked=bars[ie][2]==bars[ie][3],turnover=top[d][name])
                if t["entry_locked"] or e>NOTIONAL:
                    t["status"]="unfillable"
                elif t["open"]:
                    t["status"]="censored"
                elif t["anomaly"] or bars[j][2]==bars[j][3]:
                    t["status"]="unresolved"
                else:
                    qty=int(NOTIONAL/e)
                    t.update(status="complete",net_pct=100*price_path(e,t["px"],qty,turnover=t["turnover"])/(e*qty))
                book["rr3_40."+t["id"]].add(t)
                if t["id"]=="vcp":
                    candidates.append(t)
                out.write(json.dumps({"kind":"hypothetical",**t},allow_nan=False)+"\n")
            if sym in intra:
                intraday_study(call,sym,bars,dates,intra[sym],cache,book,counts)
            if (num+1)%50==0:
                print("Completed",num+1,"continuous segments")
        alpha=alpha_study(call,cache)
        technical=alpha_technical.run(cache)
    # Detect refresh races before publishing any new report.
    if any(digest(barpath(r["symbol"],r["tf"]))!=r["sha256"] for r in m["bars"]) or audit.actions()[1]!=action_id:
        raise RuntimeError("Inputs changed during run. Resume on a stable cache")
    (cache/"events.part").replace(cache/"events.jsonl")
    portfolio,ledger=cash_book(candidates)
    save(cache/"cash-ledger.json",ledger)
    report=dict(id=m["id"], at=now(), run=cache.name, cutoff_exclusive=CUTOFF, counts=dict(counts),
                status="exploratory only" if series else "no usable pre-cutoff daily data",
                assumptions="unverified support, identity, adjustments and membership. No strategy promotion",
                segments=len(series),swing_signals=dict(signals),alpha=alpha, alpha_technical=technical, vcp_cash=portfolio,
                five_minute="no eligible tape" if not intra else "see counts, long only",
                metrics={k:s.report() for k,s in sorted(book.items())})
    save(OUT/"baseline.json",report)
    print(report["status"],len(series),"segments",len(book),"series of outcomes")
