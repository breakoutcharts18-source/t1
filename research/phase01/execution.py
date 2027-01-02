"""Fixed cash-equity sensitivity model. Separate from both original cost engines."""
from collections import Counter
import math

CAPITAL = 1_000_000
NOTIONAL = 100_000


def charges(buy, sell, intraday=False):
    brokerage = sum(min(20., .0003*x) for x in (buy, sell)) if intraday else 0.
    taxable = brokerage + (.0000307+.000001)*(buy+sell)
    stt = .00025*sell if intraday else .001*(buy+sell)
    stamp = (.00003 if intraday else .00015)*buy
    return 1.18*taxable + stt + stamp + (0 if intraday else 15.34)


def price_path(entry, exit_px, qty, intraday=False, turnover=0):
    # Frozen T1 liquidity tiers. Unknown turnover gets the least liquid assumption.
    slip = .0005 if turnover >= 5e8 else .0012 if turnover >= 1e8 else .0025
    buy = round(entry*qty*(1+slip),2)
    sell = round(exit_px*qty*(1-slip),2)
    return round(sell-buy-charges(buy, sell, intraday),2)


def screen_window(bars, i, horizon=10):
    """Signal close -> next open to Hth close. Never infer an outcome from a partial window."""
    if i+horizon >= len(bars):
        return {"status":"censored"}
    path = bars[i+1:i+horizon+1]
    entry, last = path[0][1], path[-1][4]
    if path[0][2] == path[0][3] or path[-1][2] == path[-1][3] or entry>NOTIONAL:
        return {"status":"unresolved"}
    qty = int(NOTIONAL/entry)
    recent=bars[max(0,i-19):i+1]
    turnover=sum(b[4]*b[5] for b in recent)/20 if len(recent)==20 else 0
    return dict(status="complete", entry_day=path[0][0], exit_day=path[-1][0],
                gross_pct=100*(last/entry-1), net_pct=100*price_path(entry,last,qty,turnover=turnover)/(entry*qty),
                mfe_pct=100*(max(x[2] for x in path)/entry-1),
                mae_pct=100*(min(x[3] for x in path)/entry-1))


class Summary:
    def __init__(self):
        self.counts = Counter()
        self.total = 0.

    def add(self, row):
        self.counts[row["status"]] += 1
        if row["status"] == "complete":
            self.total += row["net_pct"]

    def report(self):
        n = self.counts["complete"]
        return dict(counts=dict(self.counts), mean_net_pct=round(self.total/n,5) if n else None)


def cash_book(candidates):
    # One VCP scenario, integer shares and cash reservations. No leverage or same-day recycling.
    cash, held, ledger, rejected = CAPITAL, {}, [], Counter()
    for t in sorted(candidates, key=lambda r:(r["entryDay"],-r["rs"],r["sym"])):
        day, sym, e = t["entryDay"], t["sym"], t["entry"]
        for name, old in list(held.items()):
            if old["resolved"] and old["exitDay"] < day:
                cash += old["reserved"] + old["net"]
                del held[name]
        if t["market"] is not True:
            rejected["regime_unknown_or_down"] += 1
            continue
        if sym in held or len(held) >= 10:
            rejected["slots_or_duplicate"] += 1
            continue
        if t["entry_locked"]:
            rejected["locked_open"] += 1
            continue
        # Reserve 0.5% buy-side buffer. Fixed initial-capital risk and position limits.
        qty = math.floor(min(NOTIONAL, cash, .01*t["turnover"])/(1.005*e))
        qty = min(qty, math.floor(.0075*CAPITAL/(e-t["stop"])))
        if qty <= 0:
            rejected["cash_or_size"] += 1
            continue
        reserve = round(qty*e*1.005,2)
        cash -= reserve
        if cash < -1e-6:
            raise AssertionError("negative available cash")
        ok = t["status"] == "complete"
        pos = dict(sym=sym, day=day, exitDay=t["exitDay"] if ok else None, qty=qty, resolved=ok,
                   reserved=reserve, net=price_path(e,t["px"],qty,turnover=t["turnover"]) if ok else None)
        held[sym] = pos
        ledger.append(pos)
    closed = [x for x in ledger if x["resolved"]]
    return dict(entered=len(ledger), resolved=len(closed), unresolved=len(ledger)-len(closed),
                rejected=dict(rejected), realized_inr=round(sum(x["net"] for x in closed),2),
                portfolio_return=None, status="exploratory cash scenario, no dated sector limits"), ledger
