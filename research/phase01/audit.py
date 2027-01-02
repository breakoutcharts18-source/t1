"""Read only the existing local cache. Treat counts, assumptions and fills separately."""
from collections import Counter, defaultdict
import csv
import pickle
import re
from datetime import date
from pathlib import Path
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


def session_calendar(days, benchmark):
    """Peer evidence can fill unknown years, but cannot open an explicit holiday."""
    threshold = max(1, max(days.values(), default=0) * .5)
    peer = set(benchmark) | {d for d, n in days.items() if n >= threshold}
    if peer:
        for t in pd.date_range(min(peer), max(peer)):
            d = t.date().isoformat()
            if regular(d) is True:
                peer.add(d)
    return sorted(d for d in peer if regular(d) is not False)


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
    missing = off = full = 0
    sample = []
    if width:
        aligned = ((clock >= 555) & (clock < 930) & ((clock-555) % width == 0)
                   & (d.index == d.index.floor("min")))
        off = int((~aligned).sum())
        counts = Counter(dates[aligned & ~dup])
        for day in days:
            if regular(day) is False:
                continue
            end = 930 if day < as_of.date().isoformat() else min(930, as_of.hour*60+as_of.minute)
            expect = len(range(555, 930, width)) if end == 930 else max(0, (end-555)//width)
            n = max(0, expect-counts[day])
            if n and len(sample) < 4:
                sample.append([day, n])
            missing += n
            full += int(end == 930 and n == 0)
    jump = np.abs(d.close.pct_change(fill_method=None).to_numpy()) > .35
    zero = int(sum(v == 0))
    bad = bool(invalid.any() or dup.any() or off or not d.index.is_monotonic_increasing)
    flags = []
    if not width and len(days) < 2:
        flags.append("single_daily_session")
    if width and max(counts.values(), default=0) <= 1:
        flags.append("at_most_one_bar_per_session")
    conflicts = [day for day in days if regular(day) is False]
    return dict(rows=len(d), pre_cutoff_rows=int((dates < CUTOFF).sum()),
                first=days[0], last=days[-1], sessions=len(days), days=days,
                duplicates=int(dup.sum()), unordered=not d.index.is_monotonic_increasing,
                invalid=int(invalid.sum()), zero_volume=zero, locked=int(sum(h == l)),
                future=int(sum(d.index > as_of)), off_grid=off, missing_buckets=missing,
                gap_examples=sample, jumps=int(jump.sum()), jump_examples=list(dates[jump][:5]),
                calendar_conflicts=len(conflicts), conflict_examples=conflicts[:4],
                full_grid_sessions=full if width else None, coverage_flags=flags,
                structure_ok=not bad and not any(d.index > as_of),
                adjustment="unknown", index=index)


def action_file():
    for base in (MARKET, OUT/"inputs"):
        file = base/"meta/corpactions.csv"
        if trusted_file(file, base):
            return file
    return None


def actions():
    file = action_file()
    refs = defaultdict(set)
    if file:
        with file.open(encoding="utf-8-sig", newline="") as fh:
            for r in csv.DictReader(fh):
                x = {k.strip().lower(): (v or "").strip() for k,v in r.items() if k}
                day = (x.get("ex_date") or x.get("exdate") or "")[:10]
                if re.fullmatch(r"\d{4}-\d\d-\d\d", day):
                    refs[x.get("symbol", "").upper()].add(day)
    return refs, digest(file) if file else None


def validate(m=None):
    m = m or inventory()
    from datetime import datetime
    stamp = datetime.now(IST)
    refs, action_sha = actions()
    days, reports = Counter(), {}
    signature = key([Path(__file__).read_text(encoding="utf-8"),
                     Path(__file__).with_name("common.py").read_text(encoding="utf-8"),
                     CAL, pd.__version__, np.__version__])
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
        if tf == "1d" and not r["index"] and entry["structure_ok"] and not entry["coverage_flags"]:
            days.update(entry["days"])
        if (i+1) % 100 == 0:
            print("Checked", i+1, "files")
    nifty = reports.get("1d/NIFTY", {})
    calendar = session_calendar(days, nifty["days"] if nifty.get("structure_ok") and not nifty["coverage_flags"] else [])
    totals = Counter()
    conflicts, missing_dates, coverage = Counter(), Counter(), Counter()
    jump_checks = {}
    for name, r in reports.items():
        if "error" in r:
            totals["unreadable"] += 1
            continue
        known = set(r.pop("days"))
        gaps = [d for d in calendar if r["first"] <= d <= r["last"] and d not in known]
        conflicts.update(d for d in known if regular(d) is False)
        missing_dates.update(gaps)
        coverage.update(r["coverage_flags"])
        symbol = name.split("/")[1]
        if not r["index"]:
            for day in r["jump_examples"]:
                jump_checks[f"{symbol}/{day}"] = day in refs.get(symbol, set()) if refs else None
        r.update(missing_sessions=len(gaps), session_examples=gaps[:4],
                 action_dates_in_span=sum(r["first"] <= d <= r["last"] for d in refs.get(name.split("/")[1], [])) if refs else None)
        for k in ("rows","pre_cutoff_rows","duplicates","invalid","zero_volume","locked","off_grid","future","jumps",
                  "missing_buckets","missing_sessions","calendar_conflicts"):
            totals[k] += r[k]
    result = dict(at=now(), id=m["id"], totals=dict(totals), reports=reports, calendar=calendar,
                  calendar_basis="Known regular sessions and closures override NIFTY and half-peak participation. Other years use observed dates. Gaps include possible suspensions.",
                  conflicts_by_date=dict(sorted(conflicts.items())),
                  candidate_file_gaps_by_date=dict(sorted(missing_dates.items())),
                  coverage_flags=dict(coverage),
                  jump_example_ex_date_matches=jump_checks,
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
    if pos < 261:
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


def replay_sample(pool, tf):
    """Take distinct entry events. Select by keys only, without using returns or exit reason."""
    daily = tf == "1d"
    event = ["sym", "d_in"] if daily else ["sym", "ts", "side"]
    group = ["strat", "exit"] if daily else ["strat"]
    # Stable under row reordering, including a different multiprocessing completion order.
    keys = group + event + ([] if daily else ["trend"])
    pool = pool.sort_values(keys, kind="stable")
    groups = pool.groupby(group, sort=True, observed=True)
    used, names = set(), set()
    for round_no in range(2 if daily else 1):
        for _, part in groups:
            # Visit the earlier and later halves first on successive passes.
            part = part.sort_values([event[1], "sym"], kind="stable")
            mid = (len(part)+1)//2
            halves = [part.iloc[:mid], part.iloc[mid:]]
            best = None
            for half in (reversed(halves) if round_no else halves):
                if half.empty:
                    continue
                # Choose a fixed, key-independent starting point inside each half.
                start = len(half)//2
                ordered = pd.concat([half.iloc[start:], half.iloc[:start]])
                for row in ordered.itertuples():
                    e = tuple(getattr(row, k) for k in event)
                    if e in used:
                        continue
                    if best is None or row.sym not in names:
                        best = row, e
                    if row.sym not in names:
                        break
                if best and best[0].sym not in names:
                    break
            if best:
                row, e = best
                used.add(e)
                names.add(row.sym)
                yield row
                if not daily and len(used) >= 12:
                    return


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
                hashes = {r["symbol"]:r["sha256"] for r in m["bars"] if r["tf"] == tf}
                for row in replay_sample(pool, tf):
                    try:
                        path = barpath(row.sym, tf)
                        raw = candles(path)
                        if digest(path) != hashes.get(row.sym):
                            raise RuntimeError("Bar source changed during replay")
                        raw = raw[raw.index < pd.Timestamp(CUTOFF, tz=IST)]
                        sample = replay_swing(row, raw) if tf=="1d" else replay_intra(row, raw, tf)
                    except (ValueError, OSError, TypeError, KeyError, IndexError, AttributeError) as e:
                        sample = dict(status="unresolved", error=type(e).__name__)
                    examples.append(dict(symbol=row.sym, strategy=row.strat, side=None if tf=="1d" else int(row.side),
                                         when=str(row.d_in if tf=="1d" else int(row.ts)),
                                         variant=row.exit if tf=="1d" else row.trend, **sample))
            result.update(samples=examples, replay_counts=dict(Counter(r["status"] for r in examples)),
                          replay_symbols=len({r["symbol"] for r in examples}),
                          replay_events=len({(r["symbol"],r["when"],r["side"]) for r in examples}),
                          replay_dates=len({r["when"][:10] if tf=="1d" else str(pd.Timestamp(
                              int(r["when"]), unit="s", tz=IST).date()) for r in examples}),
                          replay_cells=len({(r["strategy"],str(r["variant"])) for r in examples}),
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
