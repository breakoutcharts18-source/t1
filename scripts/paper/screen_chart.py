"""Render a Telegram photo from completed intraday or daily candles."""
from datetime import date
from functools import lru_cache
import json
import sys

from PIL import Image, ImageDraw, ImageFont

WIDTH, HEIGHT = 1200, 800
DAILY_HEIGHT, AVERAGE = 940, "#99baff"
BG, GRID, TEXT, DIM = "#09121c", "#223445", "#f4f8fd", "#a8bed0"
LIME, UP, DOWN, PIVOT = "#c6fa75", "#42d9b1", "#ff7b89", "#ffc16b"


@lru_cache(maxsize=32)
def font(size, bold=False):
    return ImageFont.truetype("DejaVuSans" + ("-Bold" if bold else "") + ".ttf", size)


def hhmm(t):
    return f"{t // 60:02d}:{t % 60:02d}"


def panel(a):
    daily = a["mode"] == "daily"
    height = DAILY_HEIGHT if daily else HEIGHT
    img = Image.new("RGB", (WIDTH, height), BG)
    draw = ImageDraw.Draw(img)

    def label(x, y, text, size, color=TEXT, bold=False, anchor="lm", limit=1100):
        while size > 14 and draw.textlength(text, font=font(size, bold)) > limit:
            size -= 1
        draw.text((x, y), text, font=font(size, bold), anchor=anchor, fill=color)

    bars = a["bars"]
    width, end = (1, len(bars)-1) if daily else (a["width"], a["t"])
    down = a["side"] == "SELL" if daily else a["mode"] == "bear"
    accent, pivot, cam = (DOWN, "S1", "L4") if down else (UP, "R1", "H4")
    close, level = (bars[-1]["c"], a["fill"]) if daily else (a["c"], a["level"])
    digits = 4 if level != close and round(level, 2) == round(close, 2) else 2
    draw.rounded_rectangle((45, 35, 119, 103), radius=15, fill=LIME)
    label(82, 68, "T1", 36, BG, True, "mm")
    label(144, 68, a["symbol"], 49, bold=True, limit=560 if daily else 630)
    name = f"{a['lab']} Lab  ·  {a['side']}" if daily else a["name"]
    label(1152, 68, ("↓ " if down else "↑ ") + name, 39, accent, True, "rm", 425)
    stamp = date.fromisoformat(a["date"]).strftime("%d %b %Y")
    frame = f"1D    /    {stamp}    /    EOD" if daily else f"{width} MIN    /    {stamp}    /    {hhmm(end)} IST"
    label(48, 142, "NSE CASH    /    " + frame, 27, DIM)
    label(1152, 142, "PAPER TRADE" if daily else "DELAYED", 24, PIVOT, True, "rm")

    left, right, top, bottom = 48, 949, 198, 590
    lo = min(level, min(b["l"] for b in bars))
    hi = max(level, max(b["h"] for b in bars))
    averages = [b["sma"] for b in bars if b.get("sma") is not None]
    if averages:
        lo, hi = min(lo, min(averages)), max(hi, max(averages))
    pad = max((hi - lo) * 0.16, 0.02)
    lo, hi = lo - pad, hi + pad

    def y(price):
        return round(top + (hi - price) * (bottom - top) / (hi - lo))

    # Plot trading sessions in order, keeping gaps between intraday intervals.
    slots = 1 + (end - bars[0]["t"]) // width
    step = (right - left) / max(slots, 2)
    x_end = (right + left) / 2 if slots == 1 else right - step / 2

    def x(t):
        return round(x_end - (end - t) / width * step)

    hl_half = max(2, min(45, step * .48))
    hl_rad = max(0, min(8, int(hl_half) - 2))
    draw.rounded_rectangle((x(end) - hl_half, top,
                            x(end) + hl_half, bottom), hl_rad, fill="#192d3d")
    py, cy = y(level), y(close)
    mid = (py + cy) // 2
    py_tag, cy_tag = py, cy
    if abs(py - cy) < 56:
        shift = 28 if close < level else -28
        py_tag, cy_tag = mid - shift, mid + shift
    for i in range(5):
        v = hi - i * (hi - lo) / 4
        row = y(v)
        draw.line((left, row, right, row), GRID, 2)
        if min(abs(row - cy_tag), abs(row - py_tag)) > 41:
            label(1145, row, f"{v:,.2f}", 24, DIM, anchor="rm", limit=174)
    if daily:
        volume_max = max(b["volume"] for b in bars)
        draw.line((left, 730, right, 730), GRID, 2)
        label(1150, 649, "VOLUME", 20, DIM, True, "rm")
        label(1150, 693, f"{bars[-1]['volume']:,.0f}", 24, TEXT, True, "rm", 178)
    for i in range(left, right - 10, 21):
        draw.line((i, py, i + 12, py), PIVOT, 3)
    half = max(4, min(29, round(step * .29)))
    for b in bars:
        col = UP if b["c"] > b["o"] else DOWN if b["c"] < b["o"] else DIM
        bx = x(b["t"])
        start, stop = sorted((y(b["o"]), y(b["c"])))
        draw.line((bx, y(b["h"]), bx, y(b["l"])), col, 3)
        draw.rectangle((bx - half, start, bx + half, max(stop, start + 3)), col)
        if daily and b["volume"]:
            volume_height = max(1, round(102 * b["volume"] / volume_max))
            draw.rectangle((bx-half, 729-volume_height, bx+half, 729), col)
    if len(averages) > 1:
        draw.line([(x(b["t"]), y(b["sma"])) for b in bars if b["sma"] is not None],
                  AVERAGE, width=4, joint="curve")
    # Identify the signal or trade candle even when the price tags coincide.
    dx = x(end)
    tip = y(bars[-1]["h"] if down else bars[-1]["l"]) + (-10 if down else 10)
    base = tip + (-17 if down else 17)
    draw.polygon([(dx, tip), (dx - 11, base), (dx + 11, base)], accent)
    for i in range(dx + half, right, 12):
        draw.line((i, cy, min(i + 6, right), cy), accent, 3)
    for raw, ty, val, col in [(py, py_tag, level, PIVOT), (cy, cy_tag, close, accent)]:
        draw.line((right, raw, 971, ty), col, 3)
        draw.rounded_rectangle((968, ty - 23, 1154, ty + 23), 7, fill=col)
        label(1061, ty, f"{val:,.{digits}f}", 27, BG, True, "mm", 170)
    count = min(5, slots)
    for i in range(count):
        t = end - round(i * (slots - 1) / max(1, count - 1)) * width
        if daily:
            day = date.fromisoformat(bars[t]["date"]).strftime("%d %b")
            label(max(51, x(t)), 767, day, 23, DIM, t == end, "mm")
        else:
            label(x(t), 627, hhmm(t), 24, DIM, t == end, "mm")

    draw.line((48, height - 134, 1152, height - 134), GRID, 2)
    if daily:
        last = bars[-1]
        average = f"₹{last['sma']:,.2f}" if last["sma"] is not None else "—"
        extra = ("INITIAL STOP", a["stop"]) if a["stop"] else ("DAY OPEN", last["o"])
        values = [
            (48, "EXIT" if down else "ENTRY", f"₹{level:,.{digits}f}", PIVOT),
            (341, "DAY CLOSE", f"₹{close:,.{digits}f}", accent),
            (636, "20D SMA", average, AVERAGE),
            (932, extra[0], f"₹{extra[1]:,.2f}", TEXT),
        ]
    else:
        values = [
            (48, "CLOSE", f"₹{close:,.{digits}f}", accent),
            (341, "MONTHLY " + pivot, f"₹{level:,.{digits}f}", PIVOT),
            (636, "DAILY " + cam, f"₹{a['cam']:,.2f}", TEXT),
            (932, "VS " + pivot, f"{100 * (close / level - 1):+.2f}%", accent),
        ]
    for pos, name, value, color in values:
        label(pos, height - 95, name, 22, DIM, True)
        label(pos, height - 48, value, 36, color, True, limit=250 if pos < 900 else 220)
    return img


if __name__ == "__main__":
    rows = json.load(sys.stdin)
    if not 1 <= len(rows) <= 4:
        raise ValueError("Invalid page length")
    panels = [panel(row) for row in rows]
    sheet = Image.new("RGB", (WIDTH, sum(p.height for p in panels)), GRID)
    top = 0
    for p in panels:
        sheet.paste(p, (0, top))
        if top:
            ImageDraw.Draw(sheet).line((0, top, WIDTH, top), GRID, 6)
        top += p.height
    sheet.save(sys.stdout.buffer, format="PNG")
