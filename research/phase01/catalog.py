"""Maintainer-only. Regenerate after explicit review of a new strategy version."""
import ast
import hashlib
import json
import re
from common import HERE, ROOT

# Exact versioned executable locations, including scanner families outside Swing Lab.
FAMILIES = {
    "scripts/paper/channel.mjs": "checkChannel, deliver",
    "scripts/paper/charts.mjs": "dailyPanel, renderCharts, outcome",
    "scripts/trade_planner_engine.js": "trade sizing and plan scoring",
    "scripts/breadth_engine.js": "breadth and participation",
    "scripts/catalyst_engine.py": "catalyst classification",
    "scripts/market_health_engine.js": "market participation and controls",
    "alpha/experiments/plan_2026-12-29.json": "registered gates, risk limits and original trial IDs",
    "alpha/experiments/run_experiments.py": "pre-holdout experiments and acceptance tests",
    "scripts/prepare_eod.py": "read_csv",
    "scripts/swing_board.js": "portfolio preview, setup selection, ranking",
    "scripts/regime_engine.js": "market regime decisions",
    "scripts/earnings_engine.js": "earnings and acceleration filters",
    "scripts/core/indicators.js": "calc, rankRows, stage",
    "scripts/three_bo.cjs": "pauses, signals, ranks, isPro, build, outcome",
    "alpha/three_patti.py": "_pause, inspect, scan_market",
    "alpha/smc.py": "enrich_smc",
    "scripts/swing_lab_engine.js": "computeFeatures, STRATS, EXITS, followExit, runSymbolStrategy, simulatePortfolio",
    "scripts/build_suite_snapshots.mjs": "ThreeBO.build, liqRanked, SW.runFullLab",
    "scripts/lab_costs.js": "resolveExecutionPolicy, evaluateEntryChase, createCostModel",
    "scripts/intraday_engine.js": "periods, reference, checks, scan (bull, bear, wave)",
    "scripts/intraday_feed.cjs": "universe, parseChart, parseNse, parseGroww, combine",
    "alpha/daily_picker.py": "_compute_technicals, _compute_fundamentals, generate_daily_picks",
    "scripts/entry_monitor.js": "classifyAlphaPick, extractAlphaRows, syncAlphaPaperLedger",
    "scripts/lab_brain.js": "getContext, market and order controls",
    "scripts/paper/books.mjs": "swingBook, alphaBook, advance",
    "scripts/paper/screens.mjs": "matches, caption, notifyScreens",
    "scripts/swing_engine.js": "setupsAt, enrich, replay (seed, pull, three, vcp, power, ready)",
    "scripts/daily_radar.js": "dailyRadar (ready, early, quiet, vcp, pull, volume, fresh)",
    "scripts/screen.js": "config, check, rank",
    "scripts/swing_trial.js": "base and growth trial",
    "scripts/lab.js": "signals, run (coil, retest, failed, rush, lead)",
    "scripts/edge_bt.js": "run (ma_trend, mom_bo, vol_bo, rs_lead, ma_pullback)",
    "scripts/alerts_briefing.js": "built-in and custom watch screens",
    "scripts/scan_engine.js": "range contraction, tightness and near-pivot proxies",
    "scripts/aplus_screener.js": "analyzeBase, analyzeVolume, evaluateStock, evaluateUniverse",
    "scripts/research_centre_engine.js": "extractStrategySignals, simulateTrades, runFilterAblation",
    "scripts/false_breakout_engine.js": "extractEvents",
    "scripts/trade_lab.js": "breakouts, setupEvents, sectorSetup, simulate, trainFalseBreakout",
    "scripts/genesis_2x.js": "growth and catalyst scoring",
    "scripts/smart_radar.js": "buildData, gradeFor",
    "scripts/portfolio_sim_engine.js": "portfolio scenarios",
    "scripts/intelligence_engine.js": "ranking overlays",
    "scripts/institutional_engine.js": "institutional screens",
    "scripts/post_results_engine.js": "post-results signals",
    "scripts/sector_rotation.js": "rotation and participation screens",
    "scripts/smart_money.js": "structure and sweep heuristics",
    "validation/entries.cjs": "triggers, measure",
    "validation/market.cjs": "historical EOD market study",
    "studies/history.cjs": "historical screener study",
    "alpha/protocol.json": "ALPHA-001 holdout",
    "alpha/research_lab.py": "build_signals, run_winner_study, run_false_breakout_study",
    "alpha/portfolio_sim.py": "simulate_portfolio",
    "alpha/costs.py": "CostModel",
    "data/sebi-rules.json": "IST market calendar",
}
for f in ("bars","features","strategies","engine","swing","swing_live","swing_pf"):
    FAMILIES[f"local-companion/market-lab/lab/{f}.py"] = "Market Lab reference only"


def code(name):
    return (ROOT/name).read_text(encoding="utf-8")


def registry():
    sw = code("scripts/swing_lab_engine.js")
    rc = code("scripts/research_centre_engine.js")
    files = {n: hashlib.sha256(code(n).encode()).hexdigest() for n in FAMILIES}
    data = dict(upstream="8bbe2884c432012655bce0c6d18ca6c1162f0f71", sources=files, locations=FAMILIES,
                swing={m.group(1): sw.count("\n",0,m.start())+1 for m in
                       re.finditer(r"\{ key: '(\w+)', name: '[^']+', kind:", sw)},
                exits=re.findall(r"^    (\w+): \{ key:", sw, re.M),
                centre=re.findall(r"\{ id: '(\w+)', name:", rc),
                alpha=re.findall(r"setups.append\('([^']+)'\)",code("alpha/daily_picker.py")))
    for module, table in [("swing","STRATS"),("strategies","STRATEGIES")]:
        tree = ast.parse(code(f"local-companion/market-lab/lab/{module}.py"))
        mapping = next(n.value for n in tree.body if isinstance(n,ast.Assign)
                       and getattr(n.targets[0],"id","")==table)
        data["market_lab_"+module] = {k.value: ast.unparse(v) for k,v in zip(mapping.keys,mapping.values)}
    return data


if __name__=="__main__":
    (HERE/"registry.json").write_text(json.dumps(registry(),indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
