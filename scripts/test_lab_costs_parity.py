#!/usr/bin/env python3
"""Verify exact paise-level parity between alpha/costs.py and scripts/lab_costs.js."""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'alpha'))
from costs import CostModel


def main() -> int:
    cases = [
        (50000.0, 2e7, 1.0),
        (100000.0, 1e8, 1.0),
        (100000.0, 5e8, 1.0),
        (250000.0, 1e9, 1.0),
        (100000.0, 5e8, 2.0),
        (75000.0, 3e7, 2.0),
    ]
    js_script = """
const LC = require('./scripts/lab_costs.js');
const cases = JSON.parse(process.argv[1]);
const out = cases.map(([notional, turnInr, mult]) => {
  const cm = LC.createCostModel({ multiplier: mult });
  return {
    buy: LC.roundPaise(cm.buyCost(notional, turnInr)),
    sell: LC.roundPaise(cm.sellCost(notional, turnInr)),
    rt_bps: Math.round(cm.roundTripBps(notional, turnInr) * 100) / 100,
  };
});
console.log(JSON.stringify(out));
"""
    raw = subprocess.check_output(['node', '-e', js_script, json.dumps(cases)], cwd=ROOT, text=True)
    js_out = json.loads(raw)

    for (notional, turn_inr, mult), got in zip(cases, js_out):
        cm = CostModel(multiplier=mult)
        py_buy = round(cm.buy_cost(notional, turn_inr), 2)
        py_sell = round(cm.sell_cost(notional, turn_inr), 2)
        py_bps = round(cm.round_trip_bps(notional, turn_inr), 2)
        assert abs(py_buy - got['buy']) <= 0.01, f'buy mismatch {notional}/{turn_inr}/{mult}: py={py_buy} js={got["buy"]}'
        assert abs(py_sell - got['sell']) <= 0.01, f'sell mismatch {notional}/{turn_inr}/{mult}: py={py_sell} js={got["sell"]}'
        assert abs(py_bps - got['rt_bps']) <= 0.01, f'bps mismatch {notional}/{turn_inr}/{mult}: py={py_bps} js={got["rt_bps"]}'

    print(f'Cost parity passed across {len(cases)} Python <-> JS cases (<= Rs 0.01).')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
