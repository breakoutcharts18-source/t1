"""Causal Smart Money Concepts enrichment for completed daily OHLCV bars.

Adapted from SMC concepts in Nirav846/myra (MIT License, Copyright 2026 Nirav846),
myra_app/utils/smc_calculator.py at commit
9b1ae2298032800b7dbea5db479e5d08401fcc47.
Upstream: https://github.com/Nirav846/myra

Swing pivots are confirmed only after right-hand bars close; no centered-window
future leakage. These are research descriptors, not trade instructions.
"""
from __future__ import annotations
from statistics import mean
import math

def _sma(values, period):
    return mean(values[-period:]) if len(values) >= period else None

def enrich_smc(bars, swing_length=5, fvg_lookback=10):
    if swing_length < 1 or fvg_lookback < 1:
        raise ValueError("swing_length and fvg_lookback must be positive")
    rows = [tuple(row[:6]) for row in bars if isinstance(row, (list, tuple)) and len(row) >= 6]
    if not rows:
        return {"bias":"UNAVAILABLE","trend_alignment":None,"fvg":None,"liquidity":None}
    closes=[float(r[4]) for r in rows]
    highs=[float(r[2]) for r in rows]
    lows=[float(r[3]) for r in rows]
    if any(not math.isfinite(v) or v <= 0 for v in closes+highs+lows):
        return {"bias":"UNAVAILABLE","trend_alignment":None,"fvg":None,"liquidity":None}
    sma20,sma50,sma200=(_sma(closes,n) for n in (20,50,200))
    score=None
    if sma20 is not None and sma50 is not None and sma200 is not None:
        score=int(sma50>sma200)-int(sma50<sma200)+int(sma20>sma50)-int(sma20<sma50)
    bias="BULLISH" if score==2 else "BEARISH" if score==-2 else "MIXED" if score is not None else "INSUFFICIENT_HISTORY"

    fvg=None
    for i in range(max(2,len(rows)-fvg_lookback),len(rows)):
        if lows[i] > highs[i-2]:
            kind,bottom,top="bullish",highs[i-2],lows[i]
        elif highs[i] < lows[i-2]:
            kind,bottom,top="bearish",highs[i],lows[i-2]
        else:
            continue
        later=rows[i+1:]
        if kind=="bullish":
            filled=any(float(r[3])<=bottom for r in later)
            touched=any(float(r[3])<=top for r in later)
        else:
            filled=any(float(r[2])>=top for r in later)
            touched=any(float(r[2])>=bottom for r in later)
        status="filled" if filled else "partially_mitigated" if touched else "active"
        close=closes[-1]
        distance=0.0 if bottom<=close<=top else (bottom-close if close<bottom else close-top)/close*100.0
        fvg={"type":kind,"status":status,"top":round(top,2),"bottom":round(bottom,2),
             "age_sessions":len(rows)-1-i,"gap_pct":round((top/bottom-1)*100,3),
             "distance_pct":round(distance,3)}

    last_high=last_low=None
    end=len(rows)-swing_length
    for i in range(swing_length,max(swing_length,end)):
        wh=highs[i-swing_length:i+swing_length+1]
        wl=lows[i-swing_length:i+swing_length+1]
        if highs[i]==max(wh) and wh.count(highs[i])==1:
            last_high=highs[i]
        if lows[i]==min(wl) and wl.count(lows[i])==1:
            last_low=lows[i]
    close=closes[-1]
    levels=[]
    if last_high is not None: levels.append(("above" if last_high >= close else "below", last_high))
    if last_low is not None: levels.append(("above" if last_low >= close else "below", last_low))
    nearest=min(levels,key=lambda x:abs(x[1]-close)) if levels else None
    liquidity=None
    if nearest:
        liquidity={"side":nearest[0],"level":round(nearest[1],2),
          "distance_pct":round(abs(nearest[1]-close)/close*100,3),
          "confirmed_swing_high":round(last_high,2) if last_high is not None else None,
          "confirmed_swing_low":round(last_low,2) if last_low is not None else None,
          "confirmation_bars":swing_length}
    return {"bias":bias,"trend_alignment":score,
      "sma20":round(sma20,2) if sma20 is not None else None,
      "sma50":round(sma50,2) if sma50 is not None else None,
      "sma200":round(sma200,2) if sma200 is not None else None,
      "fvg":fvg,"liquidity":liquidity,
      "method":"3-candle FVG + confirmed swing pivots + 20/50/200 SMA alignment"}
