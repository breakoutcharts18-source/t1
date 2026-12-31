"""Read only the existing local cache. Treat counts, assumptions and fills separately."""
from collections import Counter, defaultdict
import csv
import pickle
import re
from datetime import date
from common import (CUTOFF, DATA, IST, MARKET, OUT, ROOT, SYMBOL, TFS, TRADES,
                    barpath, digest, frame, key, now, read, save, source_id, trusted_file)
import numpy as np
import pandas as pd

OHLCV = ["open", "high", "low", "close", "volume"]
# Read constants without importing sm.market (it creates a data directory on import).
import ast
def literal(file, name):
    for node in ast.parse(file.read_text(encoding="utf-8")).body:
        if isinstance(node, ast.Assign) and getattr(node.targets[0], "id", "") == name:
            return ast.literal_eval(node.value)
    raise ValueError(name)

LAB = ROOT/"local-companion/market-lab/lab"
INDICES = literal(LAB/"bars.py", "INDICES")
MODES = literal(LAB/"engine.py", "MODES")
CAL = read(ROOT/"data/sebi-rules.json")
SPECIAL = {r["date"]: r["is_regular_session"] for r in CAL["special_trading_sessions"]}


def regular(day):
    if day in SPECIAL:
        return SPECIAL[day]
    holidays = CAL.get("trading_holidays_" + day[:4])
    return None if holidays is None else date.fromisoformat(day).weekday() < 5 and day not in holidays


def inventory():
    if not (DATA/"bars").is_dir():
        raise FileNotFoundError("Market Lab data/bars missing. Check T1_PARENT. No download attempted.")
    records, extra = [], Counter()
    for p in sorted((DATA/"bars").rglob("*")):
        if not p.is_file():
            continue
        tf = p.parent.name
        if (tf not in TFS or not SYMBOL.fullmatch(p.stem) or ".." in p.stem or
                p != barpath(p.stem, tf) or not trusted_file(p, DATA)):
            extra["other"] += 1
            continue
        records.append(dict(symbol=p.stem, tf=tf, index=p.stem in INDICES,
                            size=p.stat().st_size, sha256=digest(p)))
    if not records:
        raise ValueError("No recognized Market Lab bar files")
    trades = {f: {"size": (DATA/f).stat().st_size, "sha256": digest(DATA/f)}
              for f in TRADES if trusted_file(DATA/f, DATA)}
    manifest = dict(at=now(), source=source_id(), pandas=pd.__version__, numpy=np.__version__, files=len(records), counts=dict(Counter(r["tf"] for r in records)),
                    unique_symbols=len({r["symbol"] for r in records}),
                    equity_candidates=len({r["symbol"] for r in records if not r["index"]}),
                    indices=sorted({r["symbol"] for r in records if r["index"]}),
                    other_files=sum(extra.values()), trades=trades, bars=records,
                    provenance="Market Lab cache path. lab/bars.py uses Yahoo quote OHLCV. Per-file origin, adjustment factors, identity and point-in-time membership unverified.",
                    survivorship="Current Nifty 500 + F&O list plus retained symbols. No delisting ledger.")
    manifest["id"] = key([records, trades, source_id(), pd.__version__, np.__version__])
    save(OUT/"manifest.json", manifest)
    print(manifest["files"], "bar files", manifest["counts"], manifest["equity_candidates"], "non-index symbols")
    return manifest


def candles(p):
    d = frame(p)
    if not isinstance(d.index, pd.DatetimeIndex) or d.index.hasnans or d.index.tz is None:
        raise ValueError("Unusable or timezone-naive timestamps")
    return d[OHLCV].astype(float).tz_convert(IST)


def inspect_one(d, tf, index, as_of):
    o, h, l, c, v = d.values.T
    invalid = (~np.isfinite(d.values).all(axis=1) | (l <= 0) | (l > np.minimum(o, c)) |
               (h < np.maximum(o, c)) | (v < 0))
    dates = d.index.strftime("%Y-%m-%d")
    days = sorted(set(dates))
    clock = d.index.hour * 60 + d.index.minute
    width = TFS[tf]
    dup = d.index.duplicated() if width else dates.duplicated()
    missing = off = 0
    sample = []
    if width:
        aligned = ((clock >= 555) & (clock < 930) & ((clock-555) % width == 0)
                   & (d.index == d.index.floor("min")))
        off = int((~aligned).sum())
        counts = Counter(dates[aligned & ~dup])
        for day in days:
            if SPECIAL.get(day) is False:
                continue
            end = 930 if day < as_of.date().isoformat() else min(930, as_of.hour*60+as_of.minute)
            expect = len(range(555, 930, width)) if end == 930 else max(0, (end-555)//width)
            n = max(0, expect-counts[day])
            if n and len(sample) < 4:
                sample.append([day, n])
            missing += n
    jump = np.abs(d.close.pct_change(fill_method=None).to_numpy()) > .35
    zero = int(sum(v == 0))
    bad = bool(invalid.any() or dup.any() or off or not d.index.is_monotonic_increasing)
    return dict(rows=len(d), first=days[0], last=days[-1], sessions=len(days), days=days,
                duplicates=int(dup.sum()), unordered=not d.index.is_monotonic_increasing,
                invalid=int(invalid.sum()), zero_volume=zero, locked=int(sum(h == l)),
                future=int(sum(d.index > as_of)), off_grid=off, missing_buckets=missing,
                gap_examples=sample, jumps=int(jump.sum()), jump_examples=list(dates[jump][:5]),
                calendar_conflicts=sum(regular(day) is False for day in days),
                structure_ok=not bad and not any(d.index > as_of),
                adjustment="unknown", index=index)


def actions():
    file = MARKET/"meta/corpactions.csv"
    refs = defaultdict(set)
    if trusted_file(file, MARKET):
        with file.open(encoding="utf-8-sig", newline="") as fh:
            for r in csv.DictReader(fh):
                x = {k.strip().lower(): (v or "").strip() for k,v in r.items() if k}
                day = (x.get("ex_date") or x.get("exdate") or "")[:10]
                if re.fullmatch(r"\d{4}-\d\d-\d\d", day):
                    refs[x.get("symbol", "").upper()].add(day)
    return refs, digest(file) if trusted_file(file, MARKET) else None


def validate(m=None):
    m = m or inventory()
    from datetime import datetime
    stamp = datetime.now(IST)
    refs, action_sha = actions()
    days, reports = Counter(), {}
    signature = key([source_id(), pd.__version__, np.__version__])
    for i, r in enumerate(m["bars"]):
        sym, tf = r["symbol"], r["tf"]
        name = f"{tf}/{sym}"
        p = barpath(sym, tf)
        cache = OUT/"cache"/(key([signature, name, r["sha256"]])+".json")
        entry = read(cache)
        if not entry or entry["last"] >= stamp.date().isoformat() or entry["future"]:
            try:
                entry = inspect_one(candles(p), tf, r["index"], stamp)
                if digest(p) != r["sha256"]:
                    raise RuntimeError("Cache changed during validation. Resume after the refresh.")
                if entry["last"] < stamp.date().isoformat():
                    save(cache, entry)
            except (ValueError, KeyError, TypeError, OSError, EOFError, ImportError, AttributeError,
                    pickle.UnpicklingError) as e:
                reports[name] = {"error": type(e).__name__, "structure_ok": False}
                continue
        reports[name] = entry
        if tf == "1d" and not r["index"] and entry["structure_ok"]:
            days.update(entry["days"])
        if (i+1) % 100 == 0:
            print("Checked", i+1, "files")
    # Majority observation is a diagnostic proxy. Supplement with exchange rules where available.
    peer = {d for d, n in days.items() if n >= max(1, max(days.values())*.5)}
    peer.update(reports.get("1d/NIFTY", {}).get("days", []))
    if peer:
        for t in pd.date_range(min(peer), max(peer)):
            if regular(t.date().isoformat()) is True:
                peer.add(t.date().isoformat())
    calendar = sorted(d for d in peer if SPECIAL.get(d, True))
    totals = Counter()
    for name, r in reports.items():
        if "error" in r:
            totals["unreadable"] += 1
            continue
        known = set(r.pop("days"))
        gaps = [d for d in calendar if r["first"] <= d <= r["last"] and d not in known]
        r.update(missing_sessions=len(gaps), session_examples=gaps[:4],
                 action_dates_in_span=sum(r["first"] <= d <= r["last"] for d in refs.get(name.split("/")[1], [])) if refs else None)
        for k in ("rows","duplicates","invalid","zero_volume","locked","off_grid","future","jumps",
                  "missing_buckets","missing_sessions","calendar_conflicts"):
            totals[k] += r[k]
    result = dict(at=now(), id=m["id"], totals=dict(totals), reports=reports, calendar=calendar,
                  calendar_basis="NIFTY plus half-peak daily participation and known regular dates within span. Gaps are candidates, including suspensions.",
                  corporate_actions_sha256=action_sha, action_symbols=len(refs),
                  price_basis="Unverified. Large jumps are flags only. No adjustment or splicing.",
                  point_in_time_membership=False, approved_for_profitability=False)
    save(OUT/"validation.json", result)
    print("Validation", dict(totals))
    return result


def replay_swing(row, raw):
    """Independent implementation for three representative Market Lab brackets."""
    d = raw[raw.volume > 0]
    d = d[~d.index.duplicated(keep="last")]
    pos = list(d.index.date).index(pd.Timestamp(row.d_in).date())
    if pos < 260:
        raise ValueError("insufficient history")
    pre = d.iloc[:pos]
    c = pre.close.to_numpy()
    h, l = pre.high.to_numpy(), pre.low.to_numpy()
    prev = np.r_[c[0], c[:-1]]
    ranges = np.maximum(h-l, np.maximum(abs(h-prev), abs(l-prev)))
    atr, ema = ranges[0], c[0]
    for tr, close in zip(ranges[1:], c[1:]):
        atr += (tr-atr)/14
        ema += 2*(close-ema)/21
    up = c[-1] > c[-200:].mean() and ema > c[-50:].mean() > c[-200:].mean()
    if row.strat == "VCP tightening break":
        box = max(h[-11:-1])-min(l[-11:-1])
        fired = (up and box < 3.6*atr and c[-1] >= .92*max(h[-253:-1])
                 and c[-1] > max(h[-11:-1]) and pre.volume.iloc[-1] > 1.3*pre.volume.iloc[-51:-1].mean())
        stop = min(l[-11:-1])-.3*atr
    elif row.strat == "52-week high + volume":
        fired = c[-1] > max(h[-253:-1]) and pre.volume.iloc[-1] > 1.5*pre.volume.iloc[-51:-1].mean()
        stop = c[-1]-2.5*atr
    elif row.strat == "20-day breakout":
        fired = up and c[-1] > max(h[-21:-1])
        stop = c[-1]-2*atr
    else:
        raise ValueError("unsupported strategy")
    rr, limit = {"rr3_40": (3, 40), "rr2_20": (2, 20), "time5": (0, 5), "time10": (0, 10)}[row.exit]
    entry = d.open.iloc[pos]
    if not 0 < entry-stop <= .25*entry:
        raise ValueError("entry risk mismatch")
    target = entry+rr*(entry-stop)
    px, why = None, "time"
    for j in range(pos, min(pos+limit, len(d))):
        b = d.iloc[j]
        if b.low <= stop:
            px, why = min(b.open, stop), "stop"
            break
        if rr and b.high >= target:
            px, why = max(b.open, target), "target"
            break
        if j == pos+limit-1:
            px = b.close
    if px is None:
        return dict(status="censored")
    gross = 100*(px/entry-1)
    statutory = 2*(.0000297+.000001)
    cost = .002+.00015+1.18*(statutory+15.93/100000)+.001
    net = gross-100*cost
    risk = 100*(entry-stop)/entry
    match = (fired and str(d.index[j].date()) == str(pd.Timestamp(row.d_out).date())
             and int(row.days) == j-pos+1 and abs(row.gross-gross)<1e-4
             and abs(row.net-net)<1e-4 and abs(row.risk-risk)<1e-4 and abs(row.R-net/risk)<1e-4)
    return dict(status="match" if match else "mismatch", entry=float(entry), stop=float(stop),
                exit_day=str(d.index[j].date()), reason=why, gross_pct=float(gross),
                net_pct=float(net), signal=bool(fired), stored_net_pct=float(row.net))


def replay_intra(row, raw, tf):
    # Verify next open and 2R outcome. The saved stop is implied by risk_pct.
    t = pd.Timestamp(row.ts, unit="s", tz="UTC").tz_convert(IST)
    tape = raw[(raw.index >= t) & (raw.index.date == t.date()) &
               (raw.index.hour*60+raw.index.minute+TFS[tf] <= 915)]
    if tape.empty or tape.index[0] != t or not tape.index.is_unique:
        raise ValueError("missing or duplicate entry bar")
    entry = float(tape.open.iloc[0])
    direction = int(row.side)
    risk = row.risk_pct*entry/100
    if risk <= 0 or direction not in (-1, 1):
        raise ValueError("invalid risk or side")
    value = direction*(tape.close.iloc[-1]-entry)/risk
    conservative = value
    for b in tape.itertuples():
        lo, hi = sorted([direction*(b.low-entry), direction*(b.high-entry)])
        if lo <= -risk:
            value = -1
            conservative = min(-1, direction*(b.open-entry)/risk)
            break
        if hi >= 2*risk:
            value = conservative = 2
            break
    ok = abs(entry-row.entry)<max(.0001, entry*1e-6) and abs(value-row.rr2)<1e-4
    return dict(status="match" if ok else "mismatch", legacy_rr2=float(value),
                gap_aware_rr2=float(conservative), entry=entry, stop_source="stored risk_pct")


def count_trades(t, tf):
    daily = tf == "1d"
    event = ["sym","d_in"] if daily else ["sym","ts","side"]
    strategy = event + ["strat"]
    variant = strategy + (["exit"] if daily else ["trend"])
    if not set(variant).issubset(t.columns) or t[variant].isna().any().any():
        raise ValueError("missing trade keys")
    variants = len(t.drop_duplicates(variant))
    modes = [k for k in MODES if k in t] if not daily else []
    if not daily and len(modes) != len(MODES):
        raise ValueError("missing exit modes")
    return dict(rows=len(t), symbols=int(t.sym.nunique()), distinct_entry_events=len(t.drop_duplicates(event)),
                strategy_entries=len(t.drop_duplicates(strategy)), variant_keys=variants,
                duplicate_keys=len(t)-variants, event_key=event, variant_key=variant, exit_columns=modes,
                hypothetical_paths=variants*max(1, len(modes)), independent_samples=None,
                cash_portfolio_fills=None, index_rows=int(t.sym.isin(INDICES).sum()),
                strategies={str(k):int(n) for k,n in t.strat.value_counts().head(50).items()},
                variants={str(k):int(n) for k,n in t[variant[-1]].value_counts().head(20).items()})


def trade_audit(m=None):
    m = m or inventory()
    results = {}
    for name, info in m["trades"].items():
        tf = TRADES[name]
        cache = OUT/"cache"/(key([m["id"], name, "audit"])+".json")
        if cache.exists():
            results[name] = read(cache)
            continue
        p = DATA/name
        try:
            t = frame(p, trades=True)
            result = count_trades(t, tf)
            if tf == "1d":
                eligible = ((pd.to_datetime(t.d_in) < CUTOFF) & (pd.to_datetime(t.d_out) < CUTOFF)
                            & t.strat.isin(["20-day breakout", "52-week high + volume", "VCP tightening break"])
                            & t.exit.isin(["rr3_40", "rr2_20", "time5", "time10"]))
            else:
                eligible = t.ts < pd.Timestamp(CUTOFF, tz=IST).timestamp()
            pool = t.loc[eligible & ~t.sym.isin(INDICES)]
            examples = []
            if len(pool):
                pool = pool.sort_values(["strat","sym","d_in" if tf=="1d" else "ts"], kind="stable")
                for row in pool.groupby("strat", sort=True).head(3).head(12).itertuples():
                    try:
                        raw = candles(barpath(row.sym, tf))
                        raw = raw[raw.index < pd.Timestamp(CUTOFF, tz=IST)]
                        sample = replay_swing(row, raw) if tf=="1d" else replay_intra(row, raw, tf)
                    except (ValueError, OSError, TypeError, KeyError, IndexError, AttributeError) as e:
                        sample = dict(status="unresolved", error=type(e).__name__)
                    examples.append(dict(symbol=row.sym, strategy=row.strat,
                                         when=str(row.d_in if tf=="1d" else row.ts),
                                         variant=row.exit if tf=="1d" else row.trend, **sample))
            result.update(samples=examples, replay_counts=dict(Counter(r["status"] for r in examples)),
                          eligible_replay_rows=len(pool), outcome_cutoff_exclusive=CUTOFF,
                          source_newer_than_trades=sum(barpath(r["symbol"],tf).stat().st_mtime>p.stat().st_mtime
                            for r in m["bars"] if r["tf"]==tf))
            del pool, t
            if digest(p) != info["sha256"]:
                raise RuntimeError("trade file changed during audit")
            save(cache, result)
            results[name] = result
        except Exception as exc:
            results[name] = {"error": type(exc).__name__}
    report = dict(id=m["id"], at=now(), books=results, expected_files=list(TRADES),
                  rows=sum(r.get("rows",0) for r in results.values()),
                  verdict="Unverified simulations. Overlap, filters and exit alternatives preclude independence. No broker fills inferred.")
    save(OUT/"trades.json", report)
    print("Trade rows", report["rows"], "files", len(results), "replays",
          [r.get("replay_counts", r.get("error")) for r in results.values()])
    return report
