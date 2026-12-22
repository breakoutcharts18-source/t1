'use strict';
import sys
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from three_patti import inspect, scan_market

def make_history():
    days = []
    d = date(2025, 1, 6)
    while len(days) < 260:
        if d.weekday() < 5:
            days.append(d.isoformat())
        d += timedelta(days=1)
    bars = []
    close = 100.0
    for i, day in enumerate(days):
        prior = close
        close *= 1.0015
        open_px = prior
        high = close * 1.004
        low = min(open_px, close) * .996
        volume = 100_000.0
        if i == len(days) - 4:
            open_px = prior
            close = prior * 1.06
            high = close * 1.006
            low = prior * .997
            volume = 200_000.0
        elif i > len(days) - 4:
            close = bars[-1][4] * 1.0005
            open_px = bars[-1][4] * .999
            high = close * 1.002
            low = open_px * .998
            volume = 70_000.0
        bars.append((day, open_px, high, low, close, volume))
    return days, bars

def run():
    days, bars = make_history()
    result = inspect(bars, 91.0)
    assert result['match'], result
    assert result['pro_match'], result
    assert result['rally_age'] == 3
    assert result['rally_gain_pct'] > 5
    assert result['rally_volume_multiple'] >= 1.5
    assert result['pause_range_pct'] <= 6
    assert result['checks']['above_ema_10_20_50_200']
    assert result['checks']['rsi_14_at_least_55']
    report = scan_market({'TEST': bars}, days, {'TEST': 91.0})
    assert report['base_matches'] == 1 and report['pro_matches'] == 1
    assert report['candidates'][0]['symbol'] == 'TEST'
    broken = list(bars)
    broken[-2] = (broken[-2][0], *broken[-2][1:])
    # Remove one session: a scanner must not bridge the gap.
    broken.pop(-10)
    report = scan_market({'TEST': broken}, days, {'TEST': 91.0})
    assert report['eligible_symbols'] == 0 and report['base_matches'] == 0
    print('3 Patti continuous-session, rally/pause, base and Pro checks passed.')

if __name__ == '__main__':
    run()
