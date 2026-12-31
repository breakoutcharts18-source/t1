"""Render a Telegram photo from the validated, completed candles in this scan."""
from datetime import date
from functools import lru_cache
import json
import sys

from PIL import Image, ImageDraw, ImageFont

WIDTH, HEIGHT = 1200, 800
BG, GRID, TEXT, DIM = "#09121c", "#223445", "#f4f8fd", "#a8bed0"
LIME, UP, DOWN, PIVOT = "#c6fa75", "#42d9b1", "#ff7b89", "#ffc16b"


@lru_cache(maxsize=32)
def font(size, bold=False):
    return ImageFont.truetype("DejaVuSans" + ("-Bold" if bold else "") + ".ttf", size)


def hhmm(t):
    return f"{t // 60:02d}:{t % 60:02d}"


def panel(a):
    img = Image.new("RGB", (WIDTH, HEIGHT), BG)
    draw = ImageDraw.Draw(img)

    def label(x, y, text, size, color=TEXT, bold=False, anchor="lm", limit=1100):
        while size > 14 and draw.textlength(text, font=font(size, bold)) > limit:
            size -= 1
        draw.text((x, y), text, font=font(size, bold), anchor=anchor, fill=color)

    bars, width, end = a["bars"], a["width"], a["t"]
    down = a["mode"] == "bear"
    accent, pivot, cam = (DOWN, "S1", "L4") if down else (UP, "R1", "H4")
    close, level = a["c"], a["level"]
    digits = 4 if round(level, 2) == round(close, 2) else 2
    draw.rounded_rectangle((45, 35, 119, 103), radius=15, fill=LIME)
    label(82, 68, "T1", 36, BG, True, "mm")
    label(144, 68, a["symbol"], 49, bold=True, limit=630)
    label(1152, 68, ("↓ " if down else "↑ ") + a["name"], 39, accent, True, "rm")
    stamp = date.fromisoformat(a["date"]).strftime("%d %b %Y")
    label(48, 142, f"NSE CASH    /    {width} MIN    /    {stamp}    /    {hhmm(end)} IST", 27, DIM)
    label(1152, 142, "DELAYED", 24, PIVOT, True, "rm")

    left, right, top, bottom = 48, 949, 198, 590
    lo = min(level, min(b["l"] for b in bars))
    hi = max(level, max(b["h"] for b in bars))
    pad = max((hi - lo) * 0.16, 0.02)
    lo, hi = lo - pad, hi + pad

    def y(price):
        return round(top + (hi - price) * (bottom - top) / (hi - lo))

    # Index by the actual interval. Missing candles leave blank space.
    slots = 1 + (end - bars[0]["t"]) // width
    step = (right - left) / max(slots, 2)
    x_end = (right + left) / 2 if slots == 1 else right - step / 2

    def x(t):
        return round(x_end - (end - t) / width * step)

    draw.rounded_rectangle((x(end) - min(45, step * .48), top,
                            x(end) + min(45, step * .48), bottom), 8, fill="#192d3d")
    py, cy = y(level), y(close)
    mid = (py + cy) // 2
    py_tag, cy_tag = py, cy
    if abs(py - cy) < 56:
        shift = 28 if down else -28
        py_tag, cy_tag = mid - shift, mid + shift
    for i in range(5):
        v = hi - i * (hi - lo) / 4
        row = y(v)
        draw.line((left, row, right, row), GRID, 2)
        if min(abs(row - cy_tag), abs(row - py_tag)) > 41:
            label(1145, row, f"{v:,.2f}", 24, DIM, anchor="rm", limit=174)
    for i in range(left, right - 10, 21):
        draw.line((i, py, i + 12, py), PIVOT, 3)
    half = max(4, min(29, round(step * .29)))
    for b in bars:
        col = UP if b["c"] > b["o"] else DOWN if b["c"] < b["o"] else DIM
        bx = x(b["t"])
        start, stop = sorted((y(b["o"]), y(b["c"])))
        draw.line((bx, y(b["h"]), bx, y(b["l"])), col, 3)
        draw.rectangle((bx - half, start, bx + half, max(stop, start + 3)), col)
    # The triangle identifies the signal bar even when the close rounds to the pivot.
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
        label(x(t), 627, hhmm(t), 24, DIM, t == end, "mm")

    draw.line((48, 666, 1152, 666), GRID, 2)
    values = [
        (48, "CLOSE", f"₹{close:,.{digits}f}", accent),
        (341, "MONTHLY " + pivot, f"₹{level:,.{digits}f}", PIVOT),
        (636, "DAILY " + cam, f"₹{a['cam']:,.2f}", TEXT),
        (932, "VS " + pivot, f"{100 * (close / level - 1):+.2f}%", accent),
    ]
    for pos, name, value, color in values:
        label(pos, 705, name, 22, DIM, True)
        label(pos, 752, value, 36, color, True, limit=250 if pos < 900 else 220)
    return img


if __name__ == "__main__":
    rows = json.load(sys.stdin)
    if not 1 <= len(rows) <= 4:
        raise ValueError("Invalid page length")
    sheet = Image.new("RGB", (WIDTH, HEIGHT * len(rows)), GRID)
    for i, row in enumerate(rows):
        sheet.paste(panel(row), (0, i * HEIGHT))
        if i:
            ImageDraw.Draw(sheet).line((0, i * HEIGHT, WIDTH, i * HEIGHT), GRID, 6)
    sheet.save(sys.stdout.buffer, format="PNG")
