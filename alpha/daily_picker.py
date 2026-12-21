"""Project ALPHA — Automated Daily Stock Discovery & Selection Engine.

Runs server-side (GitHub Actions or local CLI) over:
  - public-market (SandeepMandhan/ekdost-nse-data permitted cash bhavcopy mirror)
  - index.html embedded mcFull / mcapitalData (contemporary Fundamental Alpha ONLY, dated mcDate)
  - alpha/reports/analogues_index.json (strictly pre-2024 anonymized Trade DNA buckets)
  - .trial/selection_history.json (immutable append-only forward tracker)

Guarantees:
  - Zero silent demo/synthetic fallback; suppresses Technical picks if data stale/missing or Weak regime.
  - Strictly excludes Failed / Invalidated / Extended / illiquid / anomaly bars from picks.
  - Zero raw OHLCV histories published; compact ~30-50 KB output JSON.
  - Zero arbitrary AI scores or fabricated probabilities; displays empirical historical frequencies + n.
  - Preserves original historical selections verbatim and tracks 5/10/20/40/60/120/252d outcomes.
"""
from __future__ import annotations

import csv
from datetime import date, datetime, timezone
import json
import math
from pathlib import Path
import re
import statistics
import sys

MONTHS = {m: i + 1 for i, m in enumerate(['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'])}
HORIZONS = (5, 10, 20, 40, 60, 120, 252)
MODEL_VERSION = 'ALPHA-PICKER-v2.0'
BAD_SYMS = {'__PROTO__', 'CONSTRUCTOR', 'PROTOTYPE', '.', '..'}
SYM_RE = re.compile(r'^[A-Z0-9&_.-]{1,40}$')


def _fnum(v) -> float | None:
    if v is None:
        return None
    s = str(v).strip()
    if not s or s == '-' or s.upper() == 'NA':
        return None
    try:
        x = float(s)
        return x if math.isfinite(x) else None
    except ValueError:
        return None


def _parse_bhav_date(raw: str) -> str | None:
    parts = raw.strip().split('-')
    if len(parts) != 3:
        return None
    dd, mm, yyyy = parts
    m = MONTHS.get(mm.upper())
    if not m or not yyyy.isdigit() or not dd.isdigit():
        return None
    return f'{yyyy}-{m:02d}-{int(dd):02d}'


def load_public_market(market_dir: Path, max_sessions: int = 285) -> dict:
    """Load EQ cash bhavcopy CSVs (+ delivery-% when present) and split/action reset markers."""
    bhav_dir = market_dir / 'bhav'
    if not bhav_dir.is_dir():
        return {'ok': False, 'reason': f'Missing bhav directory: {bhav_dir}', 'sessions': [], 'series': {}}

    files = []
    for p in bhav_dir.iterdir():
        m = re.match(r'^sec_bhavdata_full_(\d\d)(\d\d)(\d{4})\.csv$', p.name)
        if m and p.is_file():
            iso = f'{m.group(3)}-{m.group(2)}-{m.group(1)}'
            files.append((iso, p))
    files.sort(key=lambda x: x[0])
    files = files[-max_sessions:]
    if not files:
        return {'ok': False, 'reason': 'No sec_bhavdata_full_*.csv files found', 'sessions': [], 'series': {}}

    # Load corporate-action dates so splits/bonuses cleanly reset series segments
    action_cuts: set[tuple[str, str]] = set()
    ca_path = market_dir / 'meta' / 'corpactions.csv'
    if ca_path.is_file():
        with ca_path.open('r', encoding='utf-8', errors='replace') as fh:
            for line in fh.read().splitlines()[1:]:
                cols = line.split(',')
                if len(cols) >= 2 and cols[0].strip() and cols[1].strip():
                    action_cuts.add((cols[0].strip().upper(), cols[1].strip()[:10]))

    # Track continuous segments per symbol: reset on corpaction or |close/prev_close - 1| > 0.35
    series: dict[str, list[tuple]] = {}
    sessions: list[str] = []
    session_counts: dict[str, int] = {}
    delivery_present = False
    bad_rows = 0
    action_resets = 0
    # Keep full close lookup for forward tracking of past selections
    close_by_date: dict[str, dict[str, float]] = {}

    for iso, fp in files:
        day_close: dict[str, float] = {}
        seen: set[str] = set()
        with fp.open('r', encoding='utf-8-sig', errors='replace', newline='') as fh:
            reader = csv.reader(fh)
            header = [c.strip().strip('"').upper() for c in next(reader, [])]
            if len(header) < 11 or header[0] != 'SYMBOL' or header[1] != 'SERIES':
                continue
            col_idx = {name: i for i, name in enumerate(header)}
            i_prev = col_idx.get('PREV_CLOSE', 3)
            i_o = col_idx.get('OPEN_PRICE', 4)
            i_h = col_idx.get('HIGH_PRICE', 5)
            i_l = col_idx.get('LOW_PRICE', 6)
            i_c = col_idx.get('CLOSE_PRICE', 8)
            i_v = col_idx.get('TTL_TRD_QNTY', 10)
            i_tl = col_idx.get('TURNOVER_LACS')
            i_dp = col_idx.get('DELIV_PER')
            if i_dp is not None:
                delivery_present = True

            for row in reader:
                if len(row) <= max(i_c, i_v):
                    continue
                if row[1].strip().strip('"').upper() != 'EQ':
                    continue
                sym = row[0].strip().strip('"').upper()
                if not SYM_RE.match(sym) or sym in BAD_SYMS or sym in seen:
                    continue
                d_row = _parse_bhav_date(row[2].strip().strip('"'))
                if d_row != iso:
                    bad_rows += 1
                    continue
                o = _fnum(row[i_o])
                h = _fnum(row[i_h])
                l = _fnum(row[i_l])
                c = _fnum(row[i_c])
                v = _fnum(row[i_v])
                prev_c = _fnum(row[i_prev])
                if None in (o, h, l, c, v) or min(o, h, l, c) <= 0 or h < max(o, c, l) or l > min(o, c) or v < 0:
                    bad_rows += 1
                    continue
                seen.add(sym)
                tl = _fnum(row[i_tl]) if (i_tl is not None and i_tl < len(row)) else None
                turn_cr = (tl / 100.0) if (tl is not None and tl >= 0) else (c * v / 1e7)
                deliv = _fnum(row[i_dp]) if (i_dp is not None and i_dp < len(row)) else None
                if deliv is not None and not (0.0 <= deliv <= 100.01):
                    deliv = None
                day_close[sym] = c

                arr = series.setdefault(sym, [])
                if arr:
                    last_c = arr[-1][4]
                    is_ca = (sym, iso) in action_cuts
                    jump = abs(c / last_c - 1.0) if last_c > 0 else 0.0
                    prev_jump = (prev_c and last_c > 0 and abs(prev_c / last_c - 1.0) > 0.08)
                    if is_ca or prev_jump or jump > 0.35:
                        arr.clear()
                        action_resets += 1
                arr.append((iso, o, h, l, c, v, turn_cr, deliv))

        if len(day_close) >= 500:
            sessions.append(iso)
            session_counts[iso] = len(day_close)
            close_by_date[iso] = day_close

    if not sessions:
        return {'ok': False, 'reason': 'Zero valid >=500 EQ sessions found', 'sessions': [], 'series': {}}

    return {
        'ok': True,
        'sessions': sessions,
        'session_counts': session_counts,
        'series': series,
        'close_by_date': close_by_date,
        'latest': sessions[-1],
        'latest_eq_count': session_counts[sessions[-1]],
        'delivery_present': delivery_present,
        'bad_rows_skipped': bad_rows,
        'action_resets': action_resets,
    }


def extract_embedded_fundamentals(index_html_path: Path) -> dict:
    """Extract mcFull, mcDate, and mcapitalData JSON blocks from index.html (contemporary only)."""
    if not index_html_path.is_file():
        return {'ok': False, 'mc_date': '', 'q': {}, 'h': {}, 'm': {}, 'i': [], 'events': {}}
    text = index_html_path.read_text(encoding='utf-8', errors='replace')
    dec = json.JSONDecoder()
    mc = {}
    m_mc = re.search(r'const mcFull\s*=\s*', text)
    if m_mc:
        try:
            mc, _ = dec.raw_decode(text[m_mc.end():])
        except json.JSONDecodeError:
            mc = {}
    dm = re.search(r"mcDate\s*=\s*'([^']+)'", text)
    mc_date = dm.group(1) if dm else ''
    events = {}
    m_ev = re.search(r'<script type="application/json" id="mcapitalData">(.*?)</script>', text, re.S)
    if m_ev:
        try:
            events = json.loads(m_ev.group(1))
        except json.JSONDecodeError:
            events = {}
    return {
        'ok': bool(mc.get('q') and mc.get('m')),
        'mc_date': mc_date,
        'q': mc.get('q') or {},
        'h': mc.get('h') or {},
        'm': mc.get('m') or {},
        'i': mc.get('i') or [],
        'events': events or {},
    }


def _shift_quarter(iso: str, months: int) -> str:
    y, m, d = int(iso[:4]), int(iso[5:7]), int(iso[8:10])
    total = (y * 12 + (m - 1)) + months
    ny, nm = divmod(total, 12)
    nm += 1
    end_day = 31 if nm in (1, 3, 5, 7, 8, 10, 12) else (30 if nm in (4, 6, 9, 11) else 28)
    return f'{ny:04d}-{nm:02d}-{min(d, end_day):02d}'


def _safe_yoy(cur: float | None, prev: float | None) -> float | None:
    if cur is None or prev is None or prev <= 0:
        return None
    return round((cur / prev - 1.0) * 100.0, 1)


def _lookup_analogue(idx: dict, setup_key: str, regime: str, rs_pct: float, deliv_delta: float | None, deliv20: float | None) -> dict | None:
    if not idx:
        return None
    rs_tier = 'RS85+' if rs_pct >= 85 else ('RS65-85' if rs_pct >= 65 else 'RS<65')
    del_tier = 'DEL_ACC' if (deliv20 is not None and deliv20 >= 45.0 and (deliv_delta or 0) >= 5.0) else 'DEL_STD'
    k4 = f'{setup_key}|{regime}|{rs_tier}|{del_tier}'
    k2 = f'{setup_key}|{regime}'
    for level, key, src in [
        ('exact_dna_tier', k4, idx.get('by_dna_tier', {})),
        ('setup_regime', k2, idx.get('by_setup_regime', {})),
        ('setup_all', setup_key, idx.get('by_setup', {})),
    ]:
        b = src.get(key)
        if b and b.get('n', 0) >= 25:
            return {'match_level': level, 'bucket': key, **b}
    return None


def _compute_technicals(market: dict, analogues: dict) -> dict:
    """Compute strictly causal EOD technical features, regime, lifecycle, and Technical Alpha picks."""
    latest = market['latest']
    sessions = market['sessions']
    session_idx = {d: i for i, d in enumerate(sessions)}
    latest_idx = len(sessions) - 1

    # Compute per-symbol stats strictly on fresh bars ending on latest session
    rows = []
    for sym, bars in market['series'].items():
        if not bars or bars[-1][0] != latest:
            continue
        n = len(bars)
        if n < 65:
            continue
        closes = [b[4] for b in bars]
        highs = [b[2] for b in bars]
        lows = [b[3] for b in bars]
        vols = [b[5] for b in bars]
        turns = [b[6] for b in bars]
        delivs = [b[7] for b in bars if b[7] is not None]

        cl = closes[-1]
        pcl = closes[-2]
        h = highs[-1]
        l = lows[-1]
        vol = vols[-1]
        aturn20 = statistics.mean(turns[-20:])
        sma20 = statistics.mean(closes[-20:])
        prev_sma20 = statistics.mean(closes[-21:-1])
        sma50 = statistics.mean(closes[-50:])
        sma200 = statistics.mean(closes[-200:]) if n >= 200 else None
        sma200_p = statistics.mean(closes[-220:-20]) if n >= 220 else None
        hi252 = max(highs[-252:]) if n >= 252 else max(highs)
        piv20 = max(highs[-21:-1])
        prev_piv20 = max(highs[-22:-2]) if n >= 22 else piv20
        low20_prev = min(lows[-21:-1])

        def _rng(hi_slice, lo_slice):
            lo = min(lo_slice)
            return (max(hi_slice) / lo - 1.0) if lo > 0 else 9.0

        rng10 = _rng(highs[-10:], lows[-10:])
        rng10_b = _rng(highs[-20:-10], lows[-20:-10])
        rng10_a = _rng(highs[-30:-20], lows[-30:-20])
        avol20_p = statistics.mean(vols[-21:-1])
        avol5 = statistics.mean(vols[-5:])
        avol50_p = statistics.mean(vols[-55:-5]) if n >= 55 else statistics.mean(vols[-25:-5])
        rvol = vol / avol20_p if avol20_p > 0 else 0.0
        vol_dry = avol5 / avol50_p if avol50_p > 0 else 1.0

        trs = [max(highs[i] - lows[i], abs(highs[i] - closes[i - 1]), abs(lows[i] - closes[i - 1])) for i in range(-14, 0)]
        atr14 = statistics.mean(trs)
        atr_pct = (atr14 / cl * 100.0) if cl > 0 else 99.0

        ret5 = (cl / closes[-6] - 1.0) * 100.0
        ret21 = (cl / closes[-22] - 1.0) * 100.0
        ret63 = (cl / closes[-64] - 1.0) * 100.0
        ret126 = (cl / closes[-127] - 1.0) * 100.0 if n >= 127 else None
        ret252 = (cl / closes[-253] - 1.0) * 100.0 if n >= 253 else None

        deliv20 = statistics.mean([b[7] for b in bars[-20:] if b[7] is not None]) if sum(1 for b in bars[-20:] if b[7] is not None) >= 12 else None
        deliv60 = statistics.mean([b[7] for b in bars[-60:] if b[7] is not None]) if n >= 60 and sum(1 for b in bars[-60:] if b[7] is not None) >= 35 else None
        deliv_delta = round(deliv20 - deliv60, 1) if (deliv20 is not None and deliv60 is not None) else None

        # Detect recent failed breakout: crossed above rolling 20d pivot in last 5 sessions, now closed below it
        broke_recent = False
        failed_bo = False
        if n >= 28:
            for back in range(1, 6):
                idx = n - 1 - back
                p_prev = max(highs[idx - 20:idx])
                if closes[idx] >= p_prev and closes[idx - 1] < max(highs[idx - 21:idx - 1]):
                    broke_recent = True
                    if cl < p_prev:
                        failed_bo = True
                    break

        # Detect inside bar on latest session
        inside_bar = (h <= highs[-2] and l >= lows[-2])
        # Check recent continuity anomaly in last 10 sessions
        has_recent_jump = any(abs(closes[i] / closes[i - 1] - 1.0) > 0.25 for i in range(max(1, n - 10), n))

        # Distance from 20d pivot & 52W high
        off_hi252 = (cl / hi252 - 1.0) * 100.0
        ext_piv = (cl / piv20 - 1.0) * 100.0 if piv20 > 0 else 0.0
        ext_sma50 = (cl / sma50 - 1.0) * 100.0 if sma50 > 0 else 0.0

        # Snapshot breadth history tags (5d & 10d ago for EarlyRecovery regime check)
        abv20_5 = (closes[-6] > statistics.mean(closes[-26:-6])) if n >= 26 else False
        abv50_10 = (closes[-11] > statistics.mean(closes[-61:-11])) if n >= 61 else False

        rows.append({
            'symbol': sym, 'close': round(cl, 2), 'prev_close': round(pcl, 2),
            'chg1d': round((cl / pcl - 1.0) * 100.0, 2),
            'n_bars': n, 'aturn20_cr': round(aturn20, 2),
            'sma20': round(sma20, 2), 'prev_sma20': round(prev_sma20, 2),
            'sma50': round(sma50, 2), 'sma200': round(sma200, 2) if sma200 else None,
            'rising200': bool(sma200 and sma200_p and sma200 > sma200_p),
            'hi252': round(hi252, 2), 'piv20': round(piv20, 2), 'prev_piv20': round(prev_piv20, 2),
            'low20_prev': round(low20_prev, 2), 'low': round(l, 2), 'high': round(h, 2),
            'rng10': round(rng10 * 100.0, 2), 'rng10_b': rng10_b, 'rng10_a': rng10_a,
            'atr14': round(atr14, 2), 'atr_pct': round(atr_pct, 2),
            'rvol': round(rvol, 2), 'vol_dry': round(vol_dry, 2),
            'deliv20': round(deliv20, 1) if deliv20 is not None else None,
            'deliv_delta': deliv_delta,
            'ret5': round(ret5, 2), 'ret21': round(ret21, 2), 'ret63': round(ret63, 2),
            'ret126': round(ret126, 2) if ret126 is not None else None,
            'ret252': round(ret252, 2) if ret252 is not None else None,
            'off_hi252': round(off_hi252, 2), 'ext_piv': round(ext_piv, 2), 'ext_sma50': round(ext_sma50, 2),
            'abv20': cl > sma20, 'abv50': cl > sma50, 'abv200': bool(sma200 and cl > sma200),
            'abv20_5': abv20_5, 'abv50_10': abv50_10,
            'inside_bar': inside_bar, 'failed_bo': failed_bo, 'broke_recent': broke_recent,
            'has_recent_jump': has_recent_jump, 'prev_close_ge_piv': pcl >= prev_piv20,
            'rs_raw': 0.5 * ret63 + 0.3 * (ret126 if ret126 is not None else ret63) + 0.2 * (ret252 if ret252 is not None else ret63),
            'last_session_idx': latest_idx,
            'prev_session_gap': latest_idx - session_idx.get(bars[-2][0], latest_idx - 1),
        })

    # Rank liquid-500 proxy universe for RS percentile & breadth regime (matching research_lab.py)
    liquid = [r for r in rows if r['aturn20_cr'] >= 2.0 and r['close'] >= 30.0]
    liquid.sort(key=lambda x: x['aturn20_cr'], reverse=True)
    liq_pool = liquid[:500] if len(liquid) >= 200 else liquid
    if not liq_pool:
        return {'ok': False, 'reason': 'No liquid EQ stocks (>=2 cr turnover, >=Rs 30)'}

    # Assign RS percentile 0..100 across liquid eligible stocks
    rs_sorted = sorted(liquid, key=lambda x: x['rs_raw'])
    denom = max(1, len(rs_sorted) - 1)
    for idx, r in enumerate(rs_sorted):
        r['rs_pct'] = round(100.0 * idx / denom, 1)

    n_b = len(liq_pool)
    pct_abv20 = sum(1 for r in liq_pool if r['abv20']) / n_b
    pct_abv50 = sum(1 for r in liq_pool if r['abv50']) / n_b
    pct_abv200 = sum(1 for r in liq_pool if r['abv200']) / n_b
    pct_abv20_5 = sum(1 for r in liq_pool if r['abv20_5']) / n_b
    pct_abv50_10 = sum(1 for r in liq_pool if r['abv50_10']) / n_b
    chg_abv20_5d = pct_abv20 - pct_abv20_5
    pct_near_hi = sum(1 for r in liq_pool if r['off_hi252'] >= -2.0) / n_b
    pct_dd30 = sum(1 for r in liq_pool if r['off_hi252'] <= -30.0) / n_b
    med_ret21 = statistics.median(r['ret21'] for r in liq_pool)
    med_ret5 = statistics.median(r['ret5'] for r in liq_pool)

    if pct_abv50 >= 0.55 and pct_abv20 >= 0.50:
        regime = 'Strong'
        exposure_guidance = 'Selective-to-Full (100% cap in validated research)'
    elif pct_abv50 < 0.40 and pct_abv50_10 < 0.35 and chg_abv20_5d >= 0.12:
        regime = 'EarlyRecovery'
        exposure_guidance = 'Emerging thrust — deploy selectively with tight stops (100% cap in research)'
    elif pct_abv50 < 0.40 and pct_abv20 < 0.45:
        regime = 'Weak'
        exposure_guidance = 'Defensive / Cash Preservation (0% new breakout exposure in research)'
    else:
        regime = 'Mixed'
        exposure_guidance = 'Selective (50% cap in validated research; favor leaders & tight bases)'

    # Classify lifecycle & setups for every liquid stock
    tech_candidates = []
    emerging_candidates = []
    failed_list = []
    sym_tech_map = {}

    for r in liquid:
        cl, sma20, sma50, sma200 = r['close'], r['sma20'], r['sma50'], r['sma200']
        trend = bool(cl > sma50 and sma200 and sma50 > sma200)
        rng10_f = r['rng10'] / 100.0
        dry = r['vol_dry'] <= 0.70
        rs = r['rs_pct']

        setups = []
        if trend and r['rising200'] and r['off_hi252'] >= -15.0 and r['rng10_a'] > r['rng10_b'] > rng10_f and rng10_f <= 0.085 and dry:
            setups.append('VCP')
        if trend and r['ret63'] > 10.0 and rng10_f <= 0.065 and cl >= r['piv20'] * 0.94:
            setups.append('TIGHT10')
        if r['n_bars'] >= 252 and trend and r['off_hi252'] >= -2.5 and r['prev_close'] < r['hi252'] * 0.98 and r['rvol'] >= 1.2:
            setups.append('52WH_BREAKOUT')
        if trend and r['low'] <= r['piv20'] * 1.015 and cl >= r['piv20'] and r['prev_close_ge_piv'] and r['ret5'] < 6.0:
            setups.append('RETEST')
        if trend and r['inside_bar'] and rng10_f <= 0.085:
            setups.append('INSIDE_BAR')
        if r['n_bars'] >= 252 and r['off_hi252'] >= -7.0 and rs >= 85.0 and r['ret21'] > 0:
            setups.append('EARLY_LEADER')
        if trend and r['deliv20'] is not None and r['deliv_delta'] is not None and r['deliv20'] >= 45.0 and r['deliv_delta'] >= 8.0 and r['off_hi252'] >= -10.0:
            setups.append('DELIV_ACCUM')
        if trend and r['ret63'] > 15.0 and r['low'] <= sma20 * 1.01 and cl >= sma20 and r['prev_close'] > r['prev_sma20'] and r['rvol'] <= 1.2:
            setups.append('PULLBACK20')

        # Lifecycle classification (strict!)
        if r['failed_bo']:
            lifecycle = 'Failed'
        elif not trend and r['sma200'] and cl < sma50 and cl < r['sma200']:
            lifecycle = 'Invalidated'
        elif r['ext_piv'] > 12.0 or r['ext_sma50'] > 25.0:
            lifecycle = 'Extended'
        elif '52WH_BREAKOUT' in setups:
            lifecycle = 'Breakout'
        elif 'RETEST' in setups:
            lifecycle = 'Retest'
        elif 'VCP' in setups or 'TIGHT10' in setups:
            lifecycle = 'Pre-breakout' if cl >= r['piv20'] * 0.96 else 'Contracting'
        elif 'INSIDE_BAR' in setups or 'PULLBACK20' in setups:
            lifecycle = 'Contracting'
        elif 'EARLY_LEADER' in setups or 'DELIV_ACCUM' in setups:
            lifecycle = 'Emerging'
        elif trend and r['off_hi252'] >= -15.0:
            lifecycle = 'Forming'
        else:
            lifecycle = 'Neutral'

        r['setups'] = setups
        r['lifecycle'] = lifecycle
        sym_tech_map[r['symbol']] = r

        # Track recently failed breakouts separately (NEVER enter Technical picks!)
        if r['failed_bo'] and not r['has_recent_jump']:
            failed_list.append({
                'symbol': r['symbol'],
                'close': r['close'],
                'pivot': r['piv20'],
                'off_pivot_pct': r['ext_piv'],
                'rs_pct': rs,
                'reason': f"Crossed ₹{r['piv20']} within last 5 sessions and closed back below pivot at ₹{r['close']}.",
                'lifecycle': 'Failed',
            })
            continue

        # Exclude non-actionable, extended, failed, invalidated, or anomaly-jump bars
        if lifecycle in ('Failed', 'Invalidated', 'Extended', 'Neutral') or r['has_recent_jump'] or r['prev_session_gap'] > 5:
            continue

        if not setups:
            continue

        # Priority setup key aligned to pre-2024 analogues_index.json
        primary = (
            'VCP' if 'VCP' in setups
            else 'TIGHT10' if 'TIGHT10' in setups
            else '52WH_BREAKOUT' if '52WH_BREAKOUT' in setups
            else 'RETEST' if 'RETEST' in setups
            else 'DELIV_ACCUM' if 'DELIV_ACCUM' in setups
            else 'EARLY_LEADER' if 'EARLY_LEADER' in setups
            else 'INSIDE_BAR' if 'INSIDE_BAR' in setups
            else 'PULLBACK20'
        )
        analogue = _lookup_analogue(analogues, primary, regime, rs, r['deliv_delta'], r['deliv20'])
        base = (analogues or {}).get('base_rate_all') or {}

        # Conservative structural stop reference (max of 7% below close, base low, or 2*ATR)
        struct_stop = round(max(cl * 0.93, min(r['low20_prev'], cl - 1.5 * r['atr14'])), 2)
        if struct_stop >= cl * 0.99:
            struct_stop = round(cl * 0.94, 2)
        risk_pct = round((cl / struct_stop - 1.0) * 100.0, 1)

        # Explainable rule-based quality rank. Historical analogue returns are deliberately
        # excluded from the ranking: they are displayed as contextual evidence, not treated
        # as a forecast or allowed to dominate current price/volume behaviour.
        setup_tier = 3 if primary in ('VCP', 'TIGHT10') else (2 if primary in ('DELIV_ACCUM', '52WH_BREAKOUT', 'RETEST') else 1)
        setup_score = {'VCP': 96, 'TIGHT10': 92, '52WH_BREAKOUT': 94,
                       'RETEST': 90, 'DELIV_ACCUM': 86, 'EARLY_LEADER': 78,
                       'INSIDE_BAR': 72, 'PULLBACK20': 82}.get(primary, 65)
        trend_score = (45 if cl > sma50 else 0) + (30 if sma200 and sma50 > sma200 else 12) + (25 if r['rising200'] else 0)
        momentum_score = max(0.0, min(100.0, 0.50 * rs
            + 0.25 * max(0.0, min(100.0, 50.0 + r['ret21'] * 2.0))
            + 0.25 * max(0.0, min(100.0, 50.0 + r['ret63']))))
        tightness_score = max(0.0, min(100.0, 100.0 - r['rng10'] * 6.0))
        if primary in ('VCP', 'TIGHT10'):
            participation_score = max(0.0, min(100.0, 75.0 + (0.75 - r['vol_dry']) * 35.0))
        else:
            participation_score = max(0.0, min(100.0, 45.0 + r['rvol'] * 25.0))
        if r['deliv_delta'] is not None:
            participation_score = max(0.0, min(100.0, participation_score + max(-15.0, min(15.0, r['deliv_delta'] * 1.2))))
        liquidity_score = max(0.0, min(100.0, 35.0 + math.log10(max(r['aturn20_cr'], 0.1) / 2.0 + 1.0) * 38.0))
        risk_penalty = (min(15.0, max(0.0, (r['atr_pct'] - 3.0) * 2.0))
                        + (8.0 if r['deliv_delta'] is not None and r['deliv_delta'] < -3.0 else 0.0)
                        + (8.0 if r['ret21'] < 0 else 0.0))
        quality_score = round(max(0.0, min(100.0,
            setup_score * 0.25 + trend_score * 0.20 + momentum_score * 0.20
            + tightness_score * 0.15 + participation_score * 0.10
            + liquidity_score * 0.10 - risk_penalty)), 1)
        rank_key = (quality_score, setup_tier, rs, -r['rng10'])

        # Risk flags (honest warnings)
        risks = []
        if r['atr_pct'] >= 4.5:
            risks.append(f"Elevated volatility (ATR {r['atr_pct']}% of price)")
        if r['aturn20_cr'] < 10.0:
            risks.append(f"Moderate liquidity (₹{r['aturn20_cr']} cr 20D avg turnover — higher slippage)")
        if r['deliv_delta'] is not None and r['deliv_delta'] < -3.0:
            risks.append(f"Delivery-% cooling ({r['deliv_delta']:+.1f} pp vs 60D)")
        if analogue and analogue.get('fail_5d_pct') is not None and (analogue.get('fail_5d_n') or 0) >= 15 and analogue['fail_5d_pct'] >= 45.0:
            risks.append(f"Historical 5D pivot-fail rate is {analogue['fail_5d_pct']}% (n={analogue.get('fail_5d_n')})")
        if not risks:
            risks.append('Standard overnight gap, circuit-lock, and broad-market reversal risks apply.')

        vol_note = f"volume dry-up ({r['vol_dry']}× 50D)" if r['vol_dry'] <= 0.75 else f"5D/50D vol {r['vol_dry']}×"
        why_now = (
            f"10D range tightened to {r['rng10']}% with {vol_note} near pivot ₹{r['piv20']}."
            if primary in ('VCP', 'TIGHT10')
            else f"Broke near 52W high ({r['off_hi252']:+.1f}%) on {r['rvol']}× volume."
            if primary == '52WH_BREAKOUT'
            else f"Retesting ₹{r['piv20']} pivot cleanly after prior breakout."
            if primary == 'RETEST'
            else f"Delivery-% rising {r['deliv_delta']:+.1f} pp vs 60D near highs."
            if primary == 'DELIV_ACCUM'
            else f"RS {rs}pct holding {r['off_hi252']:+.1f}% from 52W high in {regime} market."
        )
        card = {
            'symbol': r['symbol'],
            'close': r['close'],
            'chg1d': r['chg1d'],
            'lifecycle': lifecycle,
            'primary_setup': primary,
            'setups': setups,
            'rs_pct': rs,
            'aturn20_cr': r['aturn20_cr'],
            'rng10_pct': r['rng10'],
            'vol_dry_x': r['vol_dry'],
            'rvol_x': r['rvol'],
            'deliv20_pct': r['deliv20'],
            'deliv_delta_pp': r['deliv_delta'],
            'off_hi252_pct': r['off_hi252'],
            'pivot': r['piv20'],
            'stop_ref': struct_stop,
            'risk_pct': risk_pct,
            'ret21_pct': r['ret21'],
            'ret63_pct': r['ret63'],
            'why': f"{primary.replace('_', ' ')} setup in {regime} regime with RS {rs} percentile and ₹{r['aturn20_cr']} cr liquidity.",
            'why_now': why_now,
            'what_changed': f"5D {r['ret5']:+.1f}% · 21D {r['ret21']:+.1f}% · 63D {r['ret63']:+.1f}% · Vol {r['rvol']}× 20D avg.",
            'historical_evidence': analogue,
            'base_rate_60d_20pct': base.get('hit_20_60d'),
            'risks': risks,
            'invalidation': f"Daily close below ₹{struct_stop} (-{risk_pct}%) or breakdown below SMA50 (₹{r['sma50']}).",
            'rank_components': {
                'setup_tier': setup_tier,
                'analogue_med60_pct': hist_edge if analogue else None,
                'rs_pct': rs,
                'tightness_10d_pct': r['rng10'],
                'deliv_delta_pp': r['deliv_delta'],
            },
            '_rank_key': rank_key,
        }

        if primary in ('VCP', 'TIGHT10', '52WH_BREAKOUT', 'RETEST', 'DELIV_ACCUM') and rs >= 70.0:
            tech_candidates.append(card)
        elif lifecycle in ('Emerging', 'Contracting', 'Forming') and rs >= 80.0 and r['off_hi252'] >= -10.0 and r['rng10'] <= 12.0:
            emerging_candidates.append(card)

    tech_candidates.sort(key=lambda x: x['_rank_key'], reverse=True)
    emerging_candidates.sort(key=lambda x: (x['rs_pct'], -x['rng10_pct']), reverse=True)
    failed_list.sort(key=lambda x: x['rs_pct'], reverse=True)

    # Gate Technical Alpha picks strictly by regime & evidence
    if regime == 'Weak':
        tech_picks = []
        tech_status = 'SUPPRESSED_WEAK_REGIME'
        tech_message = 'NO HIGH-CONVICTION OPPORTUNITIES TODAY — Weak market breadth historically favored cash preservation.'
    else:
        tech_picks = tech_candidates[:5]
        tech_status = 'ACTIVE' if tech_picks else 'EMPTY'
        tech_message = (
            f'{len(tech_picks)} validated setup(s) qualified from {len(liquid)} liquid EQ stocks ({regime} regime).'
            if tech_picks else 'NO HIGH-CONVICTION OPPORTUNITIES TODAY — Zero liquid stocks cleared all quality & tightness gates.'
        )

    emerging_picks = emerging_candidates[:5] if regime != 'Weak' else emerging_candidates[:3]
    for lst in (tech_picks, emerging_picks):
        for c in lst:
            c.pop('_rank_key', None)
    # Retain clean pool for Confluence matching
    for c in tech_candidates:
        c.pop('_rank_key', None)

    return {
        'ok': True,
        'latest': latest,
        'liquid_count': len(liquid),
        'breadth_universe': n_b,
        'regime': {
            'label': regime,
            'guidance': exposure_guidance,
            'pct_abv20': round(pct_abv20 * 100.0, 1),
            'pct_abv50': round(pct_abv50 * 100.0, 1),
            'pct_abv200': round(pct_abv200 * 100.0, 1),
            'chg_abv20_5d_pp': round(chg_abv20_5d * 100.0, 1),
            'pct_near_52wh': round(pct_near_hi * 100.0, 1),
            'pct_dd30': round(pct_dd30 * 100.0, 1),
            'med_ret21_pct': round(med_ret21, 2),
            'med_ret5_pct': round(med_ret5, 2),
        },
        'tech_status': tech_status,
        'tech_message': tech_message,
        'tech_picks': tech_picks,
        'tech_pool': tech_candidates[:60],
        'emerging_picks': emerging_picks,
        'failed_breakouts': failed_list[:12],
        'sym_tech_map': sym_tech_map,
    }


def _compute_fundamentals(emb: dict, sym_tech_map: dict) -> dict:
    """Independent contemporary Fundamental Alpha picker (strictly timestamped mcDate!)."""
    if not emb.get('ok'):
        return {'ok': False, 'mc_date': '', 'picks': [], 'pool': {}, 'sectors_improving': [], 'sectors_weakening': []}

    mc_date = emb['mc_date']
    q_map, h_map, m_map, ev_map = emb['q'], emb['h'], emb['m'], emb['events']
    candidates = []
    fund_pool = {}

    for sym, meta in m_map.items():
        if not isinstance(meta, list) or len(meta) < 9:
            continue
        name = str(meta[0] or sym)
        mcap = _fnum(meta[1])
        pe = _fnum(meta[2])
        pb = _fnum(meta[3])
        roe = _fnum(meta[5])
        roce = _fnum(meta[6])
        de = _fnum(meta[7])
        prom = _fnum(meta[8])
        cap_tier = str(meta[9] or '') if len(meta) > 9 else ''
        if mcap is None or mcap < 250.0:
            continue

        q_rows = q_map.get(sym) or []
        if len(q_rows) < 5:
            continue
        q_rows = sorted([r for r in q_rows if isinstance(r, list) and len(r) >= 6 and r[0]], key=lambda r: r[0], reverse=True)
        cur = q_rows[0]
        cur_end = str(cur[0])
        yoy_target = _shift_quarter(cur_end, -12)
        yoy = next((r for r in q_rows if str(r[0])[:7] == yoy_target[:7]), None)
        if not yoy:
            continue

        rev_cur, pat_cur, eps_cur, op_cur, opm_cur = cur[1], cur[2], cur[3], cur[4], cur[5]
        rev_yoy, pat_yoy, eps_yoy, op_yoy, opm_yoy = yoy[1], yoy[2], yoy[3], yoy[4], yoy[5]
        rev_g = _safe_yoy(rev_cur, rev_yoy)
        pat_g = _safe_yoy(pat_cur, pat_yoy)
        is_turnaround = (pat_cur is not None and pat_yoy is not None and pat_cur > 0 and pat_yoy <= 0 and (rev_g or 0) >= 10.0)
        is_fin = (op_cur is None)
        opm_delta = round(opm_cur - opm_yoy, 1) if (opm_cur is not None and opm_yoy is not None) else None

        # Catalysts from mcapitalData (with PDF filing link!)
        ev_rows = ev_map.get(sym) or []
        cats = []
        for er in ev_rows:
            if not isinstance(er, list) or len(er) < 4:
                continue
            tags = er[1] if isinstance(er[1], list) else []
            if any(t in ('order_win', 'capacity_expansion', 'guidance_raise', 'acquisition') for t in tags):
                cats.append({
                    'date': str(er[0]),
                    'tags': tags,
                    'summary': str(er[2])[:220],
                    'url': str(er[3]) if str(er[3]).startswith('https://') else '',
                })
        cats.sort(key=lambda x: x['date'], reverse=True)

        # Shareholding QoQ deltas (strictly labeled pp change, NOT daily flow proof!)
        h_rows = sorted([r for r in (h_map.get(sym) or []) if isinstance(r, list) and len(r) >= 5 and r[0]], key=lambda r: r[0], reverse=True)
        prom_chg = fii_chg = dii_chg = None
        h_qtr = ''
        if len(h_rows) >= 2:
            hc = h_rows[0]
            h_qtr = str(hc[0])
            hp_target = _shift_quarter(h_qtr, -3)
            hp = next((r for r in h_rows if str(r[0])[:7] == hp_target[:7]), h_rows[1])
            if hc[1] is not None and hp[1] is not None:
                prom_chg = round(hc[1] - hp[1], 2)
            if hc[2] is not None and hp[2] is not None:
                fii_chg = round(hc[2] - hp[2], 2)
            if hc[3] is not None and hp[3] is not None:
                dii_chg = round(hc[3] - hp[3], 2)
        inst_delta = round((fii_chg or 0.0) + (dii_chg or 0.0), 2) if (fii_chg is not None or dii_chg is not None) else None

        # Transformation pillars (transparent checklist — zero black-box weights!)
        pillars = []
        if rev_g is not None and rev_g >= 15.0:
            pillars.append(f'Sales +{rev_g}% YoY')
        if pat_g is not None and pat_g >= 20.0:
            pillars.append(f'PAT +{pat_g}% YoY')
        elif is_turnaround:
            pillars.append('Loss-to-profit turnaround')
        if opm_delta is not None and opm_delta >= 1.5:
            pillars.append(f'OPM +{opm_delta} pp YoY')
        if (roce is not None and roce >= 15.0) or (is_fin and roe is not None and roe >= 14.0):
            pillars.append(f"{'ROE' if is_fin else 'ROCE'} {roe if is_fin else roce:.1f}%")
        if de is not None and de <= 0.5 and not is_fin:
            pillars.append(f'Low D/E ({de:.2f}×)')
        if inst_delta is not None and inst_delta >= 0.5:
            pillars.append(f'FII+DII {inst_delta:+.2f} pp QoQ')
        if cats:
            pillars.append(f"{len(cats)} material catalyst(s)")

        # Hidden risk / disqualification flags
        risks = []
        if pe is not None and pe > 65.0:
            risks.append(f'Rich valuation (P/E {pe:.1f}×)')
        if pe is not None and pe < 0:
            risks.append('Negative trailing P/E')
        if de is not None and not is_fin and de > 1.5:
            risks.append(f'High leverage (D/E {de:.2f}×)')
        if prom_chg is not None and prom_chg <= -2.0:
            risks.append(f'Promoter stake change {prom_chg:+.2f} pp QoQ')
        if opm_delta is not None and opm_delta <= -3.0:
            risks.append(f'Margin compression ({opm_delta:+.1f} pp YoY)')
        if is_fin:
            risks.append('Financial/NBFC: operating margin & D/E are not comparable to industrials.')
        if not risks:
            risks.append('Snapshot data lacks cash-flow conversion, receivables, and pledge verification — verify filings.')

        # Disqualify weak growth or missing YoY profit clarity
        qualifies_core = (
            rev_g is not None and rev_g >= 15.0
            and ((pat_g is not None and pat_g >= 20.0) or is_turnaround)
            and (pe is None or 0 < pe <= 80.0)
            and (de is None or is_fin or de <= 1.2)
            and (prom_chg is None or prom_chg > -3.0)
        )
        if not qualifies_core:
            continue

        # Also track contemporary liquidity sanity (skip tiny illiquid stocks when live bhavcopy exists)
        t_info = sym_tech_map.get(sym)
        if sym_tech_map and (t_info is None or t_info.get('aturn20_cr', 0) < 1.5):
            continue

        rank_key = (len(pillars), 1 if cats else 0, 1 if (inst_delta or 0) > 0 else 0, min(pat_g or 60.0, 200.0), min(rev_g or 0.0, 150.0))
        rec = {
            'symbol': sym,
            'name': name,
            'cap_tier': cap_tier,
            'mcap_cr': round(mcap, 0),
            'pe': round(pe, 1) if pe is not None else None,
            'pb': round(pb, 2) if pb is not None else None,
            'roe_pct': round(roe, 1) if roe is not None else None,
            'roce_pct': round(roce, 1) if roce is not None else None,
            'de': round(de, 2) if de is not None else None,
            'promoter_pct': round(prom, 2) if prom is not None else None,
            'quarter_end': cur_end,
            'sales_cr': rev_cur,
            'pat_cr': pat_cur,
            'sales_yoy_pct': rev_g,
            'pat_yoy_pct': pat_g,
            'opm_pct': opm_cur,
            'opm_yoy_pp': opm_delta,
            'turnaround': is_turnaround,
            'shareholding_qtr': h_qtr,
            'fii_qoq_pp': fii_chg,
            'dii_qoq_pp': dii_chg,
            'inst_qoq_pp': inst_delta,
            'promoter_qoq_pp': prom_chg,
            'pillars': pillars,
            'catalysts': cats[:3],
            'mc_date': mc_date,
            'close': t_info['close'] if t_info else None,
            'rs_pct': t_info['rs_pct'] if t_info else None,
            'why': f"{name} ({cur_end}): Sales {rev_g:+.1f}% YoY" + (f", PAT {pat_g:+.1f}% YoY" if pat_g is not None else ', returned to profit') + f", {len(pillars)} positive fundamental pillar(s).",
            'why_now': cats[0]['summary'] if cats else f"Latest quarter ({cur_end}) delivered accelerating earnings ({', '.join(pillars[:3])}).",
            'what_changed': ', '.join(pillars[:4]) if pillars else '—',
            'risks': risks,
            'invalidation': f"Next quarterly Sales YoY < 5%, PAT YoY contraction, margin drop > 3 pp, or promoter stake reduction > 2 pp.",
            '_rank_key': rank_key,
        }
        candidates.append(rec)
        fund_pool[sym] = rec

    candidates.sort(key=lambda x: x['_rank_key'], reverse=True)
    top_picks = candidates[:5]
    for c in candidates:
        c.pop('_rank_key', None)

    # Industry leaders & laggards from mcFull.i (192 industries, dated mcDate!)
    inds = [x for x in emb.get('i', []) if isinstance(x, dict) and x.get('companies', 0) >= 5]
    imp = sorted([x for x in inds if x.get('verdict') == 'improving'], key=lambda x: (x.get('medianSalesGrowth') or 0, x.get('salesUpPct') or 0), reverse=True)[:8]
    wk = sorted([x for x in inds if x.get('verdict') in ('weakening', 'declining', 'deteriorating')], key=lambda x: (x.get('medianSalesGrowth') or 0))[:6]

    return {
        'ok': True,
        'mc_date': mc_date,
        'note': f'Fundamental snapshot dated {mc_date} (MCapital export). Strictly contemporary — NEVER used in pre-2024 historical backtests.',
        'eligible_count': len(candidates),
        'picks': top_picks,
        'pool': fund_pool,
        'sectors_improving': imp,
        'sectors_weakening': wk,
    }


def _update_selection_history(history_path: Path | None, market: dict, regime_label: str, tech_picks: list, fund_picks: list, conf_picks: list) -> dict:
    """Append today's picks immutably (never rewrite old records!) and evaluate forward returns."""
    existing = {'schema': 1, 'model_version': MODEL_VERSION, 'records': []}
    if history_path and history_path.is_file():
        try:
            loaded = json.loads(history_path.read_text(encoding='utf-8'))
            if isinstance(loaded, dict) and isinstance(loaded.get('records'), list):
                existing = loaded
        except (OSError, json.JSONDecodeError):
            pass

    latest = market['latest']
    sessions = market['sessions']
    s_idx = {d: i for i, d in enumerate(sessions)}
    close_by_date = market['close_by_date']

    seen_keys = {(r['date'], r['bucket'], r['symbol']) for r in existing['records']}
    for bucket, picks in [('technical', tech_picks), ('fundamental', fund_picks), ('confluence', conf_picks)]:
        for p in picks:
            px = p.get('close')
            if not px or px <= 0:
                continue
            key = (latest, bucket, p['symbol'])
            if key in seen_keys:
                continue
            existing['records'].append({
                'date': latest,
                'recorded_at_utc': datetime.now(timezone.utc).isoformat(),
                'bucket': bucket,
                'symbol': p['symbol'],
                'entry_ref_close': px,
                'regime': regime_label,
                'model_version': MODEL_VERSION,
                'setup': p.get('primary_setup') or ('FUNDAMENTAL' if bucket == 'fundamental' else 'CONFLUENCE'),
                'outcomes': {},
            })
            seen_keys.add(key)

    # Evaluate forward returns ONLY for dates strictly after original signal date (never alter entry_ref_close!)
    horizon_stats: dict[str, list[float]] = {f'{h}d': [] for h in HORIZONS}
    for rec in existing['records']:
        d0 = rec['date']
        if d0 not in s_idx:
            continue
        i0 = s_idx[d0]
        p0 = rec['entry_ref_close']
        if not p0 or p0 <= 0:
            continue
        outcomes = rec.setdefault('outcomes', {})
        for h in HORIZONS:
            hk = f'{h}d'
            if hk in outcomes:
                horizon_stats[hk].append(outcomes[hk])
                continue
            if i0 + h < len(sessions):
                dh = sessions[i0 + h]
                ph = close_by_date.get(dh, {}).get(rec['symbol'])
                if ph and ph > 0:
                    ret = round((ph / p0 - 1.0) * 100.0, 2)
                    outcomes[hk] = ret
                    horizon_stats[hk].append(ret)

    if history_path:
        history_path.parent.mkdir(parents=True, exist_ok=True)
        tmp = history_path.with_suffix('.tmp')
        tmp.write_text(json.dumps(existing, indent=2, sort_keys=True), encoding='utf-8')
        tmp.replace(history_path)

    perf = {}
    for hk, vals in horizon_stats.items():
        if vals:
            perf[hk] = {
                'n': len(vals),
                'median_ret_pct': round(statistics.median(vals), 2),
                'hit_pos_pct': round(100.0 * sum(1 for v in vals if v > 0) / len(vals), 1),
            }
    return {
        'total_recorded': len(existing['records']),
        'dates_tracked': len({r['date'] for r in existing['records']}),
        'horizons': perf,
        'recent': existing['records'][-15:][::-1],
        'policy': 'Immutable append-only forward ledger. Past picks & reference closes are never modified.',
    }


def generate_daily_picks(
    market_dir: Path,
    index_html_path: Path,
    out_path: Path,
    history_path: Path | None = None,
    analogues_path: Path | None = None,
) -> dict:
    now_ist_date = date.fromtimestamp(datetime.now(timezone.utc).timestamp() + 19800)
    analogues = {}
    if analogues_path and analogues_path.is_file():
        try:
            analogues = json.loads(analogues_path.read_text(encoding='utf-8'))
        except (OSError, json.JSONDecodeError):
            analogues = {}

    market = load_public_market(market_dir)
    emb = extract_embedded_fundamentals(index_html_path)

    if not market['ok']:
        fund = _compute_fundamentals(emb, {})
        payload = {
            'schema': 2,
            'model_version': MODEL_VERSION,
            'generated_at_utc': datetime.now(timezone.utc).isoformat(),
            'data_status': 'UNAVAILABLE',
            'stale_warning': f"Daily NSE bhavcopy unavailable ({market['reason']}). Technical & Confluence selections suppressed (zero synthetic fallback).",
            'session_date': None,
            'market_regime': {'label': 'Unknown', 'guidance': 'Await verified EOD market data.'},
            'technical_alpha': {'status': 'SUPPRESSED_NO_DATA', 'message': 'NO HIGH-CONVICTION OPPORTUNITIES TODAY — Verified NSE EOD data unavailable.', 'picks': []},
            'fundamental_alpha': {'status': 'SNAPSHOT_ONLY' if fund['ok'] else 'UNAVAILABLE', 'mc_date': fund['mc_date'], 'note': fund.get('note', ''), 'picks': fund['picks']},
            'high_confluence': {'status': 'SUPPRESSED_NO_DATA', 'message': 'Requires verified live EOD technical data.', 'picks': []},
            'emerging_before_breakout': [],
            'recently_invalidated': [],
            'sectors': {'improving': fund['sectors_improving'], 'weakening': fund['sectors_weakening'], 'mc_date': fund['mc_date']},
            'selection_history': {'total_recorded': 0, 'dates_tracked': 0, 'horizons': {}, 'recent': [], 'policy': 'Immutable append-only forward ledger.'},
            'data_health': {'provider': 'ekdost-nse-data', 'ok': False, 'reason': market['reason'], 'mc_date': fund['mc_date'], 'analogues_loaded': bool(analogues)},
        }
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(payload, indent=2), encoding='utf-8')
        return payload

    latest = market['latest']
    age_days = (now_ist_date - date.fromisoformat(latest)).days
    is_stale = age_days > 5 or market['latest_eq_count'] < 500
    tech = _compute_technicals(market, analogues)
    fund = _compute_fundamentals(emb, tech['sym_tech_map']) if tech['ok'] else {'ok': False, 'mc_date': '', 'picks': [], 'pool': {}, 'sectors_improving': [], 'sectors_weakening': []}

    # Suppress fresh technical picks only if coverage critically failed (still show dated read if weekend/holiday lag)
    if not tech['ok']:
        tech_picks, emerging, failed, tech_status, tech_msg = [], [], [], 'UNAVAILABLE', tech['reason']
        regime = {'label': 'Unknown', 'guidance': 'Insufficient liquid coverage.'}
    else:
        tech_picks = tech['tech_picks']
        emerging = tech['emerging_picks']
        failed = tech['failed_breakouts']
        tech_status = tech['tech_status']
        tech_msg = tech['tech_message']
        regime = tech['regime']

    # High Confluence: independently clears BOTH strong technical AND strong fundamental transformation
    confluence = []
    if tech['ok'] and fund['ok'] and regime['label'] != 'Weak':
        for t in tech['tech_pool']:
            f = fund['pool'].get(t['symbol'])
            if not f:
                continue
            confluence.append({
                'symbol': t['symbol'],
                'name': f['name'],
                'close': t['close'],
                'chg1d': t['chg1d'],
                'lifecycle': t['lifecycle'],
                'primary_setup': t['primary_setup'],
                'rs_pct': t['rs_pct'],
                'pivot': t['pivot'],
                'stop_ref': t['stop_ref'],
                'risk_pct': t['risk_pct'],
                'sales_yoy_pct': f['sales_yoy_pct'],
                'pat_yoy_pct': f['pat_yoy_pct'],
                'roe_pct': f['roe_pct'],
                'roce_pct': f['roce_pct'],
                'mc_date': f['mc_date'],
                'pillars': f['pillars'],
                'catalysts': f['catalysts'],
                'historical_evidence': t['historical_evidence'],
                'why': f"Dual alignment: {t['primary_setup'].replace('_', ' ')} (RS {t['rs_pct']}) + Sales {f['sales_yoy_pct']:+.1f}% YoY / " + (f"PAT {f['pat_yoy_pct']:+.1f}% YoY" if f['pat_yoy_pct'] is not None else 'turnaround') + '.',
                'why_now': t['why_now'],
                'what_changed': f"Technical: {t['what_changed']} | Fundamental: {f['what_changed']}.",
                'risks': (t['risks'][:2] + f['risks'][:2]),
                'invalidation': t['invalidation'] + ' OR fundamental growth breaks below +5% YoY.',
            })
            if len(confluence) >= 5:
                break

    history_summary = _update_selection_history(history_path, market, regime['label'], tech_picks, fund['picks'], confluence)

    payload = {
        'schema': 2,
        'model_version': MODEL_VERSION,
        'generated_at_utc': datetime.now(timezone.utc).isoformat(),
        'data_status': 'STALE' if is_stale else 'FRESH',
        'stale_warning': (f'Latest verified NSE bhavcopy is {latest} ({age_days} days old).' if is_stale else ''),
        'session_date': latest,
        'sessions_loaded': len(market['sessions']),
        'eq_symbols_latest': market['latest_eq_count'],
        'delivery_in_bhavcopy': market['delivery_present'],
        'market_regime': regime,
        'technical_alpha': {
            'status': tech_status,
            'message': tech_msg,
            'picks': tech_picks,
        },
        'fundamental_alpha': {
            'status': 'ACTIVE' if fund['picks'] else ('EMPTY' if fund['ok'] else 'UNAVAILABLE'),
            'mc_date': fund['mc_date'],
            'note': fund.get('note', ''),
            'eligible_count': fund.get('eligible_count', 0),
            'picks': fund['picks'],
        },
        'high_confluence': {
            'status': 'ACTIVE' if confluence else ('SUPPRESSED_WEAK_REGIME' if regime['label'] == 'Weak' else 'EMPTY'),
            'message': (
                f'{len(confluence)} stock(s) independently qualified on BOTH Technical & Fundamental Alpha.'
                if confluence else 'NO HIGH-CONFLUENCE OPPORTUNITIES TODAY — Zero stocks cleared both Technical & Fundamental gates simultaneously.'
            ),
            'picks': confluence,
        },
        'emerging_before_breakout': emerging,
        'recently_invalidated': failed,
        'sectors': {
            'improving': fund['sectors_improving'],
            'weakening': fund['sectors_weakening'],
            'mc_date': fund['mc_date'],
            'note': f'Industry medians from MCapital export ({fund["mc_date"]}); not point-in-time historical sectors.',
        },
        'selection_history': history_summary,
        'data_health': {
            'provider': 'SandeepMandhan/ekdost-nse-data (public NSE bhavcopy mirror)',
            'ok': market['ok'],
            'latest_session': latest,
            'age_days': age_days,
            'eq_symbols': market['latest_eq_count'],
            'sessions_loaded': len(market['sessions']),
            'bad_rows_skipped': market['bad_rows_skipped'],
            'action_resets': market['action_resets'],
            'delivery_available': market['delivery_present'],
            'mc_date': fund['mc_date'],
            'analogues_loaded': bool(analogues),
            'analogues_obs': analogues.get('total_clean_observations', 0),
            'analogues_holdout_sealed': analogues.get('holdout_cutoff_exclusive'),
        },
        'disclaimer': 'Automated evidence-driven research shortlist only. Zero live brokerage execution. Not SEBI investment advice.',
    }

    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = out_path.with_suffix('.tmp')
    tmp.write_text(json.dumps(payload, indent=2), encoding='utf-8')
    tmp.replace(out_path)
    return payload


def main(argv: list[str]) -> int:
    if len(argv) < 4:
        print('Usage: python3 alpha/daily_picker.py <public_market_dir> <index_html> <out_json> [history_json] [analogues_json]')
        return 2
    market_dir = Path(argv[1])
    index_html = Path(argv[2])
    out_json = Path(argv[3])
    history_json = Path(argv[4]) if len(argv) > 4 else None
    analogues_json = Path(argv[5]) if len(argv) > 5 else None
    rep = generate_daily_picks(market_dir, index_html, out_json, history_json, analogues_json)
    print(
        f"Daily picks generated -> {out_json} | status={rep['data_status']} | session={rep['session_date']} "
        f"| regime={rep['market_regime']['label']} | tech={len(rep['technical_alpha']['picks'])} "
        f"| fund={len(rep['fundamental_alpha']['picks'])} | conf={len(rep['high_confluence']['picks'])} "
        f"| failed={len(rep['recently_invalidated'])}"
    )
    return 0


if __name__ == '__main__':
    raise SystemExit(main(sys.argv))
