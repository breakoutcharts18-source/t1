"""3 Patti price-action scanner. Uses only continuous, completed NSE EQ sessions."""
from __future__ import annotations
from datetime import date
import math
from statistics import mean
from smc import enrich_smc

MIN_BARS = 200
DEFAULT_PRO = {"rs_min": 80.0, "rally_volume_min": 1.5, "pause_range_max": 6.0}

def _valid(row):
    if not isinstance(row, (list, tuple)) or len(row) < 6 or not isinstance(row[0], str):
        return False
    o, h, low, close, volume = row[1:6]
    vals = (o, h, low, close, volume)
    return (all(isinstance(v, (int, float)) and math.isfinite(v) for v in vals)
            and min(o, h, low, close) > 0 and volume > 0
            and h >= max(o, close) and low <= min(o, close))

def _ema(values, period):
    if len(values) < period:
        return None
    value = mean(values[:period])
    alpha = 2.0 / (period + 1.0)
    for current in values[period:]:
        value += (current - value) * alpha
    return value

def _rsi(values, period=14):
    if len(values) <= period:
        return None
    up = down = 0.0
    for i in range(1, len(values)):
        change = values[i] - values[i - 1]
        gain, loss = max(change, 0.0), max(-change, 0.0)
        if i <= period:
            up += gain
            down += loss
        else:
            up = up * (period - 1) / period + gain
            down = down * (period - 1) / period + loss
    return 100.0 * up / (up + down) if up + down else None

def _weekly(bars):
    groups = {}
    for row in bars:
        d = date.fromisoformat(row[0])
        key = (d.isocalendar().year, d.isocalendar().week)
        item = groups.get(key)
        if item is None:
            groups[key] = {"date": row[0], "high": row[2], "low": row[3],
                           "close": row[4], "volume": row[5], "days": 1}
        else:
            item["date"] = row[0]
            item["high"] = max(item["high"], row[2])
            item["low"] = min(item["low"], row[3])
            item["close"] = row[4]
            item["volume"] += row[5]
            item["days"] += 1
    return list(groups.values())

def _pause(bars, i, limit=0.5):
    for age in range(2, 6):
        j = i - age
        if j < 20:
            continue
        rally = bars[j]
        gain = 100.0 * (rally[4] / bars[j - 1][4] - 1.0)
        if gain <= 5.0:
            continue
        prev_ratio = bars[i - 1][5] / rally[5]
        last_ratio = bars[i][5] / rally[5]
        if not (0 < prev_ratio < limit and 0 < last_ratio < limit):
            continue
        pause = bars[j + 1:i + 1]
        if any(row[4] < rally[1] or row[4] / rally[4] > 1.02 for row in pause):
            continue
        high = max(row[2] for row in pause)
        low = min(row[3] for row in pause)
        prior_volume = sum(row[5] for row in bars[j - 20:j]) / 20.0
        return {
            "rally_date": rally[0], "rally_age": age, "rally_gain_pct": round(gain, 2),
            "rally_open": round(rally[1], 2), "rally_close": round(rally[4], 2),
            "rally_volume_multiple": round(rally[5] / prior_volume, 2) if prior_volume > 0 else None,
            "pause_high": round(high, 2), "pause_low": round(low, 2),
            "pause_range_pct": round(100.0 * (high / low - 1.0), 2),
            "distance_to_rally_high_pct": round(100.0 * abs(rally[2] / bars[i][4] - 1.0), 2),
        }
    return None

def inspect(bars, rs_rank=None):
    rows = [tuple(r[:6]) for r in bars]
    if len(rows) < MIN_BARS or any(not _valid(r) for r in rows[-MIN_BARS:]):
        return {"match": False, "reason": "Needs 200 consecutive valid daily sessions", "bars": len(rows)}
    closes = [r[4] for r in rows]
    i, close = len(rows) - 1, closes[-1]
    pause = _pause(rows, i)
    emas = {n: _ema(closes, n) for n in (10, 20, 50, 150, 200)}
    strength = _rsi(closes)
    last_n_volume = sum(r[5] for r in rows[-10:-1])
    volume_ratio = 9.0 * rows[-1][5] / last_n_volume if last_n_volume > 0 else None
    weeks = _weekly(rows)
    current_week = date.fromisoformat(rows[-1][0]).isocalendar()[:2]
    completed = [w for w in weeks if date.fromisoformat(w["date"]).isocalendar()[:2] != current_week]
    previous = completed[-1] if completed else None
    pivot = (previous["high"] + previous["low"] + previous["close"]) / 3.0 if previous else None
    checks = {
        "rally_pause": pause is not None,
        "above_ema_10_20_50_200": all(emas[n] is not None and close > emas[n] for n in (10, 20, 50, 200)),
        "rsi_14_at_least_55": strength is not None and round(strength) >= 55,
        "volume_ratio_at_most_1_5": volume_ratio is not None and volume_ratio <= 1.5,
        "above_previous_week_pivot": pivot is not None and close > pivot,
    }
    result = {
        "symbol": "", "date": rows[-1][0], "close": round(close, 2),
        "match": all(checks.values()), "checks": checks, "smc": enrich_smc(rows),
        "ema10": round(emas[10], 2) if emas[10] is not None else None,
        "ema20": round(emas[20], 2) if emas[20] is not None else None,
        "ema50": round(emas[50], 2) if emas[50] is not None else None,
        "ema200": round(emas[200], 2) if emas[200] is not None else None,
        "rsi14": round(strength, 1) if strength is not None else None,
        "volume_ratio": round(volume_ratio, 2) if volume_ratio is not None else None,
        "previous_week_pivot": round(pivot, 2) if pivot is not None else None,
        "rs_rank": round(rs_rank, 1) if rs_rank is not None else None,
    }
    if pause:
        result.update(pause)
    if not pause:
        return result
    prior_ema200 = _ema(closes[:-20], 200) if len(closes) >= 220 else None
    rising200 = prior_ema200 is not None and emas[200] > prior_ema200
    high252 = max(r[2] for r in rows[-252:]) if len(rows) >= 252 else None
    up_volume = down_volume = 0.0
    for k in range(max(1, i - 19), i + 1):
        if closes[k] > closes[k - 1]:
            up_volume += rows[k][5]
        elif closes[k] < closes[k - 1]:
            down_volume += rows[k][5]
    weekly_closes = [w["close"] for w in completed]
    weekly_rsi = _rsi(weekly_closes)
    weekly_rsis = [_rsi(weekly_closes[:len(weekly_closes) - offset] if offset else weekly_closes)
                   for offset in range(14)]
    weekly_mean = mean(weekly_rsis) if len(weekly_rsis) == 14 and all(v is not None for v in weekly_rsis) else None
    weekly_emas = {n: _ema(weekly_closes, n) for n in (10, 20, 50)}
    result.update({
        "rising_ema200": rising200,
        "stage2": bool(rising200 and close > emas[50] > emas[150] > emas[200]),
        "weekly_rsi": round(weekly_rsi, 1) if weekly_rsi is not None else None,
        "weekly_strength": weekly_rsi > weekly_mean if weekly_rsi is not None and weekly_mean is not None else None,
        "weekly_ema_stack": bool(weekly_emas[10] and weekly_emas[20] and weekly_emas[50]
                                 and weekly_emas[10] > weekly_emas[20] > weekly_emas[50]),
        "off_52w_high_pct": round(100.0 * (1.0 - close / high252), 2) if high252 else None,
        "up_down_volume": round(up_volume / down_volume, 2) if down_volume > 0 else None,
    })
    pro_checks = {
        "rs_rank_at_least_80": rs_rank is not None and rs_rank >= 80,
        "rally_volume_at_least_1_5x": pause.get("rally_volume_multiple") is not None and pause["rally_volume_multiple"] >= 1.5,
        "pause_range_at_most_6pct": pause["pause_range_pct"] <= 6.0,
    }
    result["pro_checks"] = pro_checks
    result["pro_match"] = result["match"] and all(pro_checks.values())
    return result

def scan_market(series, sessions, rs_by_symbol=None, eligible_symbols=None, limit=30):
    """Return compact current-session matches; reject gaps and stale symbols."""
    rs_by_symbol = rs_by_symbol or {}
    latest = sessions[-1] if sessions else ""
    candidates = []
    eligible = 0
    for symbol, raw in series.items():
        if eligible_symbols is not None and symbol not in eligible_symbols:
            continue
        if not raw or raw[-1][0] != latest or len(raw) < MIN_BARS:
            continue
        recent = raw[-min(len(raw), 520):]
        dates = [r[0] for r in recent]
        if dates != sessions[-len(recent):]:
            continue
        eligible += 1
        result = inspect(raw, rs_by_symbol.get(symbol))
        if result.get("match"):
            result["symbol"] = symbol
            candidates.append(result)
    candidates.sort(key=lambda x: (bool(x.get("pro_match")),
                                   x["rs_rank"] if x.get("rs_rank") is not None else -1,
                                   x["rally_volume_multiple"] if x.get("rally_volume_multiple") is not None else 0,
                                   -(x["pause_range_pct"] if x.get("pause_range_pct") is not None else 999)), reverse=True)
    return {
        "status": "ACTIVE" if candidates else "EMPTY", "as_of": latest,
        "eligible_symbols": eligible, "base_matches": len(candidates),
        "pro_matches": sum(bool(x.get("pro_match")) for x in candidates),
        "defaults": dict(DEFAULT_PRO),
        "criteria": [
            "A single-session close gain above 5%, 2–5 sessions ago.",
            "Two latest sessions each traded below 50% of rally-day volume; intervening closes held above the rally open and no more than 2% above the rally close.",
            "Latest close above EMA 10, 20, 50 and 200; RSI(14) at least 55.",
            "Latest volume no more than 1.5× its trailing 9-session average; close above the prior completed week's typical-price pivot.",
        ],
        "candidates": candidates[:limit],
        "coverage_note": "Only symbols with 200 consecutive valid sessions through the latest NSE session are eligible. No missing sessions are bridged.",
        "disclaimer": "Technical watchlist only; not a buy signal or a forecast of multibagger returns.",
    }
