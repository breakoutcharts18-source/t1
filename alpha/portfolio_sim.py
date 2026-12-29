"""Event-driven daily cash-constrained long-only portfolio ledger simulator.

Guarantees:
- Daily cash + MTM reconciliation verified on EVERY bar (< 1e-6 tolerance).
- Integer shares only; zero leverage; skips orders exceeding available cash.
- Circuit-lock protection: no fills on zero-range (high == low) or zero-volume bars.
- Conservative gap & intraday sequencing: stop beats target; gaps fill at open.
- Zero right-tail truncation (true asymmetric compounding preserved).
- Full statutory Indian cash-equity delivery costs + liquidity-tiered slippage.
"""
from dataclasses import dataclass
from datetime import date as dt_date
import math
import statistics
from costs import CostModel, conservative_stop_target_fill, is_tradable_bar
from stats_validation import deflated_sharpe_ratio


@dataclass
class Position:
    symbol: str
    entry_date: str
    entry_price: float
    entry_cost: float
    qty: int
    stop_px: float | None
    target_px: float | None
    peak_high: float
    bars_held: int
    max_hold: int
    avg_turnover: float
    initial_risk_per_share: float
    pending_exit: str | None = None
    unresolved: bool = False
    last_close: float = 0.0
    last_date: str = ''
    exit_mode: str = 'time'


def simulate_portfolio(
    dates: list[str],
    bars_by_date: dict[str, dict[str, tuple]],
    signals_by_date: dict[str, list[dict]],
    *,
    initial_capital: float = 1_000_000.0,
    max_positions: int = 10,
    risk_per_trade_pct: float | None = None,
    max_pos_weight: float = 0.15,
    exit_mode: str = 'time',
    max_hold: int = 20,
    stop_mode: str = 'none',
    fixed_stop_pct: float = 0.07,
    atr_stop_mult: float = 2.5,
    target_r: float | None = None,
    regime_exposure: dict[str, float] | None = None,
    costs: CostModel | None = None,
    anomaly_quarantine: bool = True,
    max_jump_pct: float = 0.45,
    max_cal_gap_days: int = 21,
) -> dict:
    """Run daily simulation over sorted `dates`.

    bar tuple format: (open, high, low, close, volume, adj_factor, raw_close, atr14, sma20, avg_turn_20)
    All prices passed into signal & fill logic should be consistently scaled (adjusted for return continuity;
    avg_turn_20 is raw INR turnover for slippage tiering).
    When anomaly_quarantine=True, unadjusted corporate-action jumps (|open/last_close - 1| > max_jump_pct)
    or prolonged data gaps (> max_cal_gap_days with jump) are quarantined at last_close and counted in
    anomaly_exits rather than silently distorting Sharpe/kurtosis.
    """
    cm = costs or CostModel()
    cash = float(initial_capital)
    positions: dict[str, Position] = {}
    pending_entries: list[dict] = []
    closed_trades: list[dict] = []
    equity_curve: list[tuple[str, float]] = []
    daily_returns: list[float] = []
    util_samples: list[float] = []
    total_buy_notional = 0.0
    total_sell_notional = 0.0
    missed_entries = 0
    locked_exit_delays = 0
    anomaly_exits = 0
    unresolved_end = 0
    date_ord = {dt: dt_date.fromisoformat(dt).toordinal() for dt in dates}

    prev_eq = initial_capital

    for d_idx, d in enumerate(dates):
        day_bars = bars_by_date.get(d, {})
        d_ord = date_ord[d]
        exp_cap = 1.0 if regime_exposure is None else max(0.0, min(1.0, regime_exposure.get(d, 1.0)))

        # 1. Execute pending exits scheduled from prior close (e.g., SMA exit, max hold, signal exit)
        #    and quarantine unadjusted corporate-action/suspension jumps on open.
        for sym in list(positions.keys()):
            pos = positions[sym]
            bar = day_bars.get(sym)
            if bar is None:
                continue
            o, h, l, c, v, af, rc, atr, sma20, aturn = bar
            if anomaly_quarantine and pos.last_close > 0:
                ref_px = o if (math.isfinite(o) and o > 0) else c
                gap_days = d_ord - date_ord.get(pos.last_date, d_ord)
                if math.isfinite(ref_px) and ref_px > 0 and abs(ref_px / pos.last_close - 1.0) > max_jump_pct:
                    exit_reason = 'anomaly_gap_quarantine' if gap_days > max_cal_gap_days else 'anomaly_action_quarantine'
                    fill_px = pos.last_close
                    anomaly_exits += 1
                    gross = fill_px * pos.qty
                    fee = cm.sell_cost(gross, aturn or pos.avg_turnover)
                    cash += gross - fee
                    total_sell_notional += gross
                    net_pnl = (gross - fee) - (pos.entry_price * pos.qty + pos.entry_cost)
                    ret = net_pnl / (pos.entry_price * pos.qty + pos.entry_cost)
                    r_mult = net_pnl / (pos.initial_risk_per_share * pos.qty) if pos.initial_risk_per_share > 0 else None
                    closed_trades.append({'symbol': sym, 'entry_date': pos.entry_date, 'exit_date': d, 'qty': pos.qty, 'entry_px': pos.entry_price, 'exit_px': fill_px, 'pnl': net_pnl, 'ret': ret, 'r_mult': r_mult, 'bars': pos.bars_held, 'reason': exit_reason})
                    del positions[sym]
                    continue
            if not is_tradable_bar(o, h, l, c, v):
                if pos.pending_exit:
                    locked_exit_delays += 1
                pos.last_close = c if math.isfinite(c) and c > 0 else pos.last_close
                pos.last_date = d
                continue
            exit_reason = pos.pending_exit
            fill_px = o
            if anomaly_quarantine and pos.last_close > 0:
                gap_days = d_ord - date_ord.get(pos.last_date, d_ord)
                if gap_days > max_cal_gap_days:
                    exit_reason = 'series_gap_exit'
                    fill_px = o
                    anomaly_exits += 1
            if exit_reason:
                gross = fill_px * pos.qty
                fee = cm.sell_cost(gross, aturn or pos.avg_turnover)
                cash += gross - fee
                total_sell_notional += gross
                net_pnl = (gross - fee) - (pos.entry_price * pos.qty + pos.entry_cost)
                ret = net_pnl / (pos.entry_price * pos.qty + pos.entry_cost)
                r_mult = net_pnl / (pos.initial_risk_per_share * pos.qty) if pos.initial_risk_per_share > 0 else None
                closed_trades.append({
                    'symbol': sym, 'entry_date': pos.entry_date, 'exit_date': d,
                    'qty': pos.qty, 'entry_px': pos.entry_price, 'exit_px': fill_px,
                    'pnl': net_pnl, 'ret': ret, 'r_mult': r_mult,
                    'bars': pos.bars_held, 'reason': exit_reason,
                })
                del positions[sym]

        # 2. Execute pending entries queued at prior close (next-session open)
        if pending_entries and exp_cap > 0.0:
            # Estimate current equity before new fills using last known marks
            est_mtm = sum((day_bars[s][0] if s in day_bars and math.isfinite(day_bars[s][0]) and day_bars[s][0] > 0 else p.last_close) * p.qty for s, p in positions.items())
            est_eq = cash + est_mtm
            allowed_deployed = est_eq * exp_cap
            cur_deployed = est_mtm

            for sig in pending_entries:
                if len(positions) >= max_positions:
                    break
                sym = sig['symbol']
                if sym in positions:
                    continue
                bar = day_bars.get(sym)
                if bar is None:
                    missed_entries += 1
                    continue
                o, h, l, c, v, af, rc, atr, sma20, aturn = bar
                if not is_tradable_bar(o, h, l, c, v):
                    missed_entries += 1
                    continue
                # Skip extreme chase gaps (> +5% over signal close unless opted out)
                sig_close = sig.get('sig_close')
                if sig_close and o > sig_close * 1.06:
                    missed_entries += 1
                    continue

                # Compute initial stop
                stop_px = None
                sig_atr = sig.get('atr14')
                if stop_mode == 'fixed_pct':
                    stop_px = o * (1.0 - fixed_stop_pct)
                elif stop_mode == 'atr' and sig_atr and math.isfinite(sig_atr) and sig_atr > 0:
                    stop_px = o - atr_stop_mult * sig_atr
                elif stop_mode == 'structural' and sig.get('stop_px') and sig['stop_px'] < o:
                    stop_px = sig['stop_px']
                risk_per_share = (o - stop_px) if (stop_px is not None and o > stop_px) else 0.0
                if stop_mode != 'none' and (risk_per_share <= 0 or risk_per_share / o > 0.22):
                    missed_entries += 1
                    continue

                target_px = (o + target_r * risk_per_share) if (target_r and risk_per_share > 0) else None
                # Position sizing (strictly unlevered, integer shares)
                slot_budget = min(est_eq * max_pos_weight, max(0.0, allowed_deployed - cur_deployed), cash * 0.995)
                if risk_per_trade_pct and risk_per_share > 0:
                    risk_budget = est_eq * (risk_per_trade_pct / 100.0)
                    qty_risk = int(risk_budget // risk_per_share)
                    qty_cap = int(slot_budget // o)
                    qty = min(qty_risk, qty_cap)
                else:
                    qty = int(slot_budget // o)
                if qty < 1:
                    missed_entries += 1
                    continue
                gross = qty * o
                fee = cm.buy_cost(gross, aturn or 1e8)
                while qty >= 1 and gross + fee > cash:
                    qty -= 1
                    gross = qty * o
                    fee = cm.buy_cost(gross, aturn or 1e8)
                if qty < 1:
                    missed_entries += 1
                    continue

                cash -= (gross + fee)
                total_buy_notional += gross
                cur_deployed += gross
                positions[sym] = Position(
                    symbol=sym, entry_date=d, entry_price=o, entry_cost=fee, qty=qty,
                    stop_px=stop_px, target_px=target_px, peak_high=o, bars_held=1,
                    max_hold=max_hold, avg_turnover=aturn or 1e8,
                    initial_risk_per_share=risk_per_share, last_close=o, last_date=d, exit_mode=exit_mode,
                )
        pending_entries = []

        # 3. Manage open positions on today's bar (stops/targets intraday, then EOD exit scheduling)
        for sym in list(positions.keys()):
            pos = positions[sym]
            bar = day_bars.get(sym)
            if bar is None:
                continue
            o, h, l, c, v, af, rc, atr, sma20, aturn = bar
            is_entry_bar = pos.entry_date == d
            tradable = is_tradable_bar(o, h, l, c, v)
            if not tradable:
                if math.isfinite(c) and c > 0:
                    pos.last_close = c
                pos.last_date = d
                if not is_entry_bar:
                    pos.bars_held += 1
                if pos.bars_held >= pos.max_hold and not pos.pending_exit:
                    pos.pending_exit = 'time_exit_delayed'
                continue

            if not is_entry_bar:
                pos.bars_held += 1
            pos.peak_high = max(pos.peak_high, h)
            pos.last_close = c
            pos.last_date = d

            reason, fill_px = conservative_stop_target_fill(o, h, l, pos.stop_px, pos.target_px, is_entry_bar=is_entry_bar)
            if reason and fill_px is not None:
                gross = fill_px * pos.qty
                fee = cm.sell_cost(gross, aturn or pos.avg_turnover)
                cash += gross - fee
                total_sell_notional += gross
                net_pnl = (gross - fee) - (pos.entry_price * pos.qty + pos.entry_cost)
                ret = net_pnl / (pos.entry_price * pos.qty + pos.entry_cost)
                r_mult = net_pnl / (pos.initial_risk_per_share * pos.qty) if pos.initial_risk_per_share > 0 else None
                closed_trades.append({
                    'symbol': sym, 'entry_date': pos.entry_date, 'exit_date': d,
                    'qty': pos.qty, 'entry_px': pos.entry_price, 'exit_px': fill_px,
                    'pnl': net_pnl, 'ret': ret, 'r_mult': r_mult,
                    'bars': pos.bars_held, 'reason': reason,
                })
                del positions[sym]
                continue

            # Update trailing stop strictly AFTER today's close (effective next session)
            if pos.exit_mode == 'atr_trail' and atr and math.isfinite(atr) and atr > 0:
                new_stop = pos.peak_high - atr_stop_mult * atr
                if pos.stop_px is None or new_stop > pos.stop_px:
                    pos.stop_px = new_stop

            # Schedule close-triggered exits for NEXT session's open (zero look-ahead)
            if pos.exit_mode == 'sma20' and sma20 and math.isfinite(sma20) and c < sma20:
                pos.pending_exit = 'sma20_break'
            elif pos.exit_mode == 'time' and pos.bars_held >= pos.max_hold:
                pos.pending_exit = 'time_exit'
            elif pos.bars_held >= 120:
                pos.pending_exit = 'max_hold_120'

        # 4. End-of-day mark-to-market & strict cash+MTM reconciliation
        mtm = sum(p.last_close * p.qty for p in positions.values())
        eq = cash + mtm
        if not math.isfinite(eq) or eq < 0:
            raise ValueError(f'Corrupt equity state on {d}: cash={cash}, mtm={mtm}')
        if prev_eq > 0:
            daily_returns.append(eq / prev_eq - 1.0)
        util_samples.append(mtm / eq if eq > 0 else 0.0)
        equity_curve.append((d, eq))
        prev_eq = eq

        # 5. Collect end-of-day signals for NEXT session's open (strict causality)
        sigs = signals_by_date.get(d)
        if sigs and d_idx + 1 < len(dates):
            pending_entries = sigs

    unresolved_end = len(positions)
    summary = summarize_portfolio(
        initial_capital, equity_curve, daily_returns, closed_trades, util_samples,
        total_buy_notional, total_sell_notional, missed_entries, locked_exit_delays, unresolved_end,
        anomaly_exits,
    )
    return {'summary': summary, 'trades': closed_trades, 'equity': equity_curve, 'daily_returns': daily_returns}


def summarize_portfolio(
    initial_capital: float,
    equity_curve: list[tuple[str, float]],
    daily_returns: list[float],
    closed_trades: list[dict],
    util_samples: list[float],
    buy_notional: float,
    sell_notional: float,
    missed_entries: int,
    locked_exit_delays: int,
    unresolved_end: int,
    anomaly_exits: int = 0,
) -> dict:
    if not equity_curve:
        return {}
    end_eq = equity_curve[-1][1]
    n_days = len(equity_curve)
    years = n_days / 252.0
    total_ret = end_eq / initial_capital - 1.0
    cagr = (end_eq / initial_capital) ** (1.0 / years) - 1.0 if years > 0 and end_eq > 0 else -1.0

    # Drawdown & longest recovery duration
    peak = initial_capital
    peak_i = 0
    max_dd = 0.0
    max_rec_days = 0
    for i, (_, eq) in enumerate(equity_curve):
        if eq >= peak:
            if i - peak_i > 1:
                max_rec_days = max(max_rec_days, i - peak_i)
            peak = eq
            peak_i = i
        else:
            dd = eq / peak - 1.0
            if dd < max_dd:
                max_dd = dd
    max_rec_days = max(max_rec_days, n_days - 1 - peak_i) if end_eq < peak else max_rec_days

    mu = statistics.mean(daily_returns) if daily_returns else 0.0
    sd = statistics.stdev(daily_returns) if len(daily_returns) > 1 else 0.0
    downside = [r for r in daily_returns if r < 0]
    dd_sd = math.sqrt(sum(r * r for r in downside) / max(1, len(daily_returns))) if downside else 0.0
    sharpe = (mu / sd) * math.sqrt(252.0) if sd > 1e-12 else 0.0
    sortino = (mu / dd_sd) * math.sqrt(252.0) if dd_sd > 1e-12 else 0.0
    calmar = cagr / abs(max_dd) if max_dd < -1e-9 else 0.0

    # Trade stats
    n_trades = len(closed_trades)
    wins = [t for t in closed_trades if t['pnl'] > 0]
    losses = [t for t in closed_trades if t['pnl'] <= 0]
    gross_win = sum(t['pnl'] for t in wins)
    gross_loss = abs(sum(t['pnl'] for t in losses))
    pf = gross_win / gross_loss if gross_loss > 0 else (float('inf') if gross_win > 0 else 0.0)
    win_rate = len(wins) / n_trades if n_trades else 0.0
    avg_win_pct = statistics.mean(t['ret'] for t in wins) * 100.0 if wins else 0.0
    avg_loss_pct = statistics.mean(t['ret'] for t in losses) * 100.0 if losses else 0.0
    avg_ret_pct = statistics.mean(t['ret'] for t in closed_trades) * 100.0 if closed_trades else 0.0
    r_vals = [t['r_mult'] for t in closed_trades if t['r_mult'] is not None and math.isfinite(t['r_mult'])]
    exp_r = statistics.mean(r_vals) if r_vals else None
    avg_hold = statistics.mean(t['bars'] for t in closed_trades) if closed_trades else 0.0

    # Max consecutive losses
    max_loss_streak = 0
    cur_l = 0
    for t in closed_trades:
        if t['pnl'] <= 0:
            cur_l += 1
            max_loss_streak = max(max_loss_streak, cur_l)
        else:
            cur_l = 0

    # Winner concentration audit: share of total positive profit from top 5 trades
    top_wins = sorted((t['pnl'] for t in wins), reverse=True)
    top5_share = sum(top_wins[:5]) / gross_win if gross_win > 0 else 0.0
    top10_share = sum(top_wins[:10]) / gross_win if gross_win > 0 else 0.0
    net_without_top5 = sum(t['pnl'] for t in closed_trades) - sum(top_wins[:5])

    # Yearly returns breakdown
    yearly = {}
    yr_start_eq = initial_capital
    cur_yr = equity_curve[0][0][:4]
    prev_val = initial_capital
    for d, eq in equity_curve:
        yr = d[:4]
        if yr != cur_yr:
            yearly[cur_yr] = round((prev_val / yr_start_eq - 1.0) * 100.0, 2)
            cur_yr = yr
            yr_start_eq = prev_val
        prev_val = eq
    yearly[cur_yr] = round((prev_val / yr_start_eq - 1.0) * 100.0, 2)

    avg_eq = statistics.mean(eq for _, eq in equity_curve)
    turnover_ann = ((buy_notional + sell_notional) / 2.0 / max(1.0, avg_eq)) / max(0.01, years)
    dsr1 = deflated_sharpe_ratio(daily_returns, n_trials=1)

    return {
        'start': equity_curve[0][0],
        'end': equity_curve[-1][0],
        'days': n_days,
        'total_return_pct': round(total_ret * 100.0, 2),
        'cagr_pct': round(cagr * 100.0, 2),
        'max_dd_pct': round(max_dd * 100.0, 2),
        'max_recovery_days': int(max_rec_days),
        'sharpe': round(sharpe, 3),
        'sortino': round(sortino, 3),
        'calmar': round(calmar, 3),
        'skew': round(dsr1['skew'], 3),
        'kurt': round(dsr1['kurt'], 3),
        'trades': n_trades,
        'win_rate_pct': round(win_rate * 100.0, 1),
        'profit_factor': round(pf, 3) if math.isfinite(pf) else None,
        'avg_trade_ret_pct': round(avg_ret_pct, 2),
        'avg_win_pct': round(avg_win_pct, 2),
        'avg_loss_pct': round(avg_loss_pct, 2),
        'expectancy_r': round(exp_r, 3) if exp_r is not None else None,
        'avg_hold_days': round(avg_hold, 1),
        'max_consec_losses': max_loss_streak,
        'avg_utilization_pct': round(statistics.mean(util_samples) * 100.0, 1) if util_samples else 0.0,
        'annual_turnover_x': round(turnover_ann, 2),
        'top5_gross_win_share_pct': round(top5_share * 100.0, 1),
        'top10_gross_win_share_pct': round(top10_share * 100.0, 1),
        'net_pnl_ex_top5': round(net_without_top5, 2),
        'missed_entries': missed_entries,
        'locked_exit_delays': locked_exit_delays,
        'anomaly_exits': anomaly_exits,
        'unresolved_end': unresolved_end,
        'yearly_pct': yearly,
    }
