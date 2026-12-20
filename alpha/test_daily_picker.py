"""Unit tests for Project ALPHA automated Daily Stock Discovery Engine."""
from datetime import date, timedelta
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from daily_picker import generate_daily_picks

MONTH_ABBR = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']


def _bhav_name(d: date) -> str:
    return f'sec_bhavdata_full_{d.day:02d}{d.month:02d}{d.year:04d}.csv'


def _bhav_date(d: date) -> str:
    return f'{d.day:02d}-{MONTH_ABBR[d.month - 1]}-{d.year:04d}'


def _write_synthetic_market(market_dir: Path, *, weak_regime: bool = False, include_failed: bool = False, n_days: int = 260) -> list[date]:
    bhav = market_dir / 'bhav'
    meta = market_dir / 'meta'
    bhav.mkdir(parents=True, exist_ok=True)
    meta.mkdir(parents=True, exist_ok=True)
    (meta / 'corpactions.csv').write_text('SYMBOL,EX_DATE,SUBJECT\n')

    # Build weekday dates ending yesterday
    end_d = date.today() - timedelta(days=1)
    days = []
    cur = end_d
    while len(days) < n_days:
        if cur.weekday() < 5:
            days.append(cur)
        cur -= timedelta(days=1)
    days.reverse()

    # 505 EQ stocks (so >=500 coverage passes): base trend depends on weak_regime
    syms = [f'STK{i:03d}' for i in range(505)]
    if include_failed:
        syms.append('FAILHI')
    syms.append('GOODVCP')

    header = 'SYMBOL,SERIES,DATE1,PREV_CLOSE,OPEN_PRICE,HIGH_PRICE,LOW_PRICE,LAST_PRICE,CLOSE_PRICE,AVG_PRICE,TTL_TRD_QNTY,TURNOVER_LACS,NO_OF_TRADES,DELIV_QTY,DELIV_PER\n'
    for idx, d in enumerate(days):
        lines = [header]
        ds = _bhav_date(d)
        for s_i, sym in enumerate(syms):
            if sym == 'GOODVCP':
                # Smooth uptrend then crisp tight 10D contraction + dry volume + rising delivery
                if idx < n_days - 30:
                    c = 100.0 + idx * 0.6
                    rng = 3.0
                    vol = 200000
                    deliv = 42.0
                elif idx < n_days - 20:
                    c = 238.0 + (idx % 3 - 1) * 5.0
                    rng = 8.0
                    vol = 180000
                    deliv = 52.0
                elif idx < n_days - 10:
                    c = 240.0 + (idx % 2) * 2.5
                    rng = 4.0
                    vol = 130000
                    deliv = 55.0
                else:
                    c = 242.0 + (idx % 2) * 0.8
                    rng = 1.2
                    vol = 75000  # Dry-up
                    deliv = 58.0
                o, h, l = c - rng * 0.3, c + rng * 0.5, c - rng * 0.5
                prev_c = c * 0.998
            elif sym == 'FAILHI':
                # Strong prior uptrend, crossed pivot 2 days ago, then crashed back below pivot
                if idx < n_days - 4:
                    c = 100.0 + idx * 0.9
                    h, l = c + 1.5, c - 1.5
                elif idx == n_days - 3:
                    # Pivot breakout day
                    c = 340.0
                    h, l = 342.0, 332.0
                elif idx == n_days - 2:
                    c = 336.0
                    h, l = 338.0, 333.0
                else:
                    # Failed back below pivot
                    c = 324.0
                    h, l = 333.0, 322.0
                o, vol, deliv, prev_c = c + 0.5, 400000, 35.0, c * 1.01
            else:
                if weak_regime:
                    c = max(40.0, 200.0 - idx * 0.45 + (s_i % 5))
                    o, h, l = c * 0.995, c * 1.015, c * 0.985
                else:
                    # Realistic noisy uptrend (swings ~10% over 10 days, not a straight line)
                    wave = ((idx * 3 + s_i) % 7 - 3) * 0.015
                    c = (80.0 + idx * (0.25 + (s_i % 10) * 0.02)) * (1.0 + wave)
                    o, h, l = c * 0.99, c * 1.025, c * 0.975
                vol = 250000
                deliv = 45.0
                prev_c = c * 0.997
            tl = (c * vol) / 100000.0  # turnover in lakhs (> 200 lakhs = > 2 cr)
            lines.append(f'{sym},EQ,{ds},{prev_c:.2f},{o:.2f},{h:.2f},{l:.2f},{c:.2f},{c:.2f},{c:.2f},{vol},{tl:.2f},500,{int(vol*deliv/100)},{deliv:.1f}\n')
        (bhav / _bhav_name(d)).write_text(''.join(lines), encoding='utf-8')
    return days


def _write_fake_index(html_path: Path) -> None:
    mc_full = {
        'q': {
            'GOODVCP': [
                ['2026-09-30', 500, 80, 8.0, 120, 24],
                ['2026-06-30', 460, 70, 7.0, 105, 22],
                ['2026-03-31', 420, 62, 6.2, 90, 21],
                ['2025-12-31', 400, 58, 5.8, 84, 21],
                ['2025-09-30', 380, 52, 5.2, 76, 20],
            ],
            'FAILHI': [
                ['2026-09-30', 300, 40, 4.0, 60, 20],
                ['2026-06-30', 290, 38, 3.8, 56, 19],
                ['2026-03-31', 280, 36, 3.6, 52, 18],
                ['2025-12-31', 270, 34, 3.4, 48, 17],
                ['2025-09-30', 220, 25, 2.5, 40, 18],
            ],
        },
        'h': {
            'GOODVCP': [
                ['2026-09-30', 60.0, 14.0, 11.0, 15.0, 0, 0, 50000],
                ['2026-06-30', 60.0, 13.0, 10.5, 16.5, 0, 0, 48000],
            ]
        },
        'm': {
            'GOODVCP': ['Good VCP Ltd', 4500, 28.0, 4.2, 0.5, 22.0, 26.0, 0.15, 60.0, 'small'],
            'FAILHI': ['Fail Breakout Ltd', 3000, 30.0, 3.0, 0.2, 18.0, 20.0, 0.20, 55.0, 'small'],
        },
        'i': [
            {'name': 'Capital Goods', 'companies': 12, 'verdict': 'improving', 'salesUpPct': 85, 'medianSalesGrowth': 22.4, 'medianProfitGrowth': 31.0, 'medianPe': 29.5},
        ],
    }
    evs = {'GOODVCP': [['2026-12-10', ['order_win'], 'Won ₹250 cr order.', 'https://www.bseindia.com/test.pdf', 'Order Win']]}
    html = f"""<html><body><script>const mcFull={json.dumps(mc_full)}; const mcDate='2026-12-13';</script><script type="application/json" id="mcapitalData">{json.dumps(evs)}</script></body></html>"""
    html_path.write_text(html, encoding='utf-8')


class DailyPickerTests(unittest.TestCase):
    def test_strong_regime_picks_and_excludes_failed_breakout(self):
        with tempfile.TemporaryDirectory() as tmp:
            t = Path(tmp)
            _write_synthetic_market(t / 'pm', weak_regime=False, include_failed=True, n_days=260)
            _write_fake_index(t / 'index.html')
            out = t / 'daily_picks.json'
            hist = t / 'history.json'
            rep = generate_daily_picks(t / 'pm', t / 'index.html', out, hist, None)
            self.assertEqual(rep['data_status'], 'FRESH')
            self.assertEqual(rep['market_regime']['label'], 'Strong')
            tech_syms = [p['symbol'] for p in rep['technical_alpha']['picks']]
            fund_syms = [p['symbol'] for p in rep['fundamental_alpha']['picks']]
            fail_syms = [p['symbol'] for p in rep['recently_invalidated']]
            self.assertIn('GOODVCP', tech_syms)
            self.assertIn('GOODVCP', fund_syms)
            self.assertNotIn('FAILHI', tech_syms, 'Failed breakout must NEVER enter Technical Alpha picks')
            self.assertIn('FAILHI', fail_syms, 'Failed breakout should appear in recently_invalidated')
            # Confirm zero raw OHLCV array leaked
            self.assertNotIn('ohlcv', out.read_text().lower())
            # Append-only history preserves original entry
            self.assertGreater(rep['selection_history']['total_recorded'], 0)
            rep2 = generate_daily_picks(t / 'pm', t / 'index.html', out, hist, None)
            self.assertEqual(rep2['selection_history']['total_recorded'], rep['selection_history']['total_recorded'])

    def test_weak_regime_outputs_zero_technical_picks(self):
        with tempfile.TemporaryDirectory() as tmp:
            t = Path(tmp)
            _write_synthetic_market(t / 'pm', weak_regime=True, include_failed=False, n_days=260)
            _write_fake_index(t / 'index.html')
            rep = generate_daily_picks(t / 'pm', t / 'index.html', t / 'out.json', t / 'h.json', None)
            self.assertEqual(rep['market_regime']['label'], 'Weak')
            self.assertEqual(len(rep['technical_alpha']['picks']), 0)
            self.assertEqual(len(rep['high_confluence']['picks']), 0)
            self.assertIn('NO HIGH-CONVICTION', rep['technical_alpha']['message'])

    def test_missing_market_suppresses_synthetic_fallback(self):
        with tempfile.TemporaryDirectory() as tmp:
            t = Path(tmp)
            _write_fake_index(t / 'index.html')
            rep = generate_daily_picks(t / 'nonexistent', t / 'index.html', t / 'out.json', None, None)
            self.assertEqual(rep['data_status'], 'UNAVAILABLE')
            self.assertEqual(len(rep['technical_alpha']['picks']), 0)


if __name__ == '__main__':
    unittest.main()
