"""Realistic Indian NSE cash-equity delivery cost, slippage, and execution rules."""
from dataclasses import dataclass
import math


@dataclass(frozen=True)
class CostModel:
    brokerage_bps: float = 0.0        # Discount equity delivery (0 bps default; stress with 5-10 bps)
    stt_buy_bps: float = 10.0         # 0.10% delivery STT buy
    stt_sell_bps: float = 10.0        # 0.10% delivery STT sell
    stamp_buy_bps: float = 1.5        # 0.015% stamp duty buy (post Jul 2020 unified rate)
    exchange_bps: float = 0.297       # 0.00297% NSE cash txn charge each side
    sebi_bps: float = 0.01            # Rs 10 / Rs 1 cr each side
    gst_rate: float = 0.18            # 18% GST on brokerage + exchange + SEBI
    dp_sell_inr: float = 15.93        # Depository charge per sell ISIN per day (incl. GST)
    slip_large_bps: float = 5.0       # >= Rs 50 cr avg daily turnover
    slip_mid_bps: float = 12.0        # Rs 10-50 cr
    slip_small_bps: float = 25.0      # < Rs 10 cr
    multiplier: float = 1.0           # Stress-test multiplier on variable friction & slippage

    def slip_bps(self, avg_turnover_inr: float) -> float:
        if not math.isfinite(avg_turnover_inr) or avg_turnover_inr < 1e8:
            base = self.slip_small_bps
        elif avg_turnover_inr < 5e8:
            base = self.slip_mid_bps
        else:
            base = self.slip_large_bps
        return base * self.multiplier

    def buy_cost(self, notional: float, avg_turnover_inr: float = 1e8) -> float:
        if not math.isfinite(notional) or notional <= 0:
            return 0.0
        brok = notional * (self.brokerage_bps * self.multiplier) / 1e4
        exch = notional * self.exchange_bps / 1e4
        sebi = notional * self.sebi_bps / 1e4
        stt = notional * self.stt_buy_bps / 1e4
        stamp = notional * self.stamp_buy_bps / 1e4
        gst = (brok + exch + sebi) * self.gst_rate
        slip = notional * self.slip_bps(avg_turnover_inr) / 1e4
        return brok + exch + sebi + stt + stamp + gst + slip

    def sell_cost(self, notional: float, avg_turnover_inr: float = 1e8) -> float:
        if not math.isfinite(notional) or notional <= 0:
            return 0.0
        brok = notional * (self.brokerage_bps * self.multiplier) / 1e4
        exch = notional * self.exchange_bps / 1e4
        sebi = notional * self.sebi_bps / 1e4
        stt = notional * self.stt_sell_bps / 1e4
        gst = (brok + exch + sebi) * self.gst_rate
        slip = notional * self.slip_bps(avg_turnover_inr) / 1e4
        dp = self.dp_sell_inr
        return brok + exch + sebi + stt + gst + slip + dp

    def round_trip_bps(self, notional: float, avg_turnover_inr: float = 1e8) -> float:
        if not math.isfinite(notional) or notional <= 0:
            return 0.0
        return (self.buy_cost(notional, avg_turnover_inr) + self.sell_cost(notional, avg_turnover_inr)) / notional * 1e4


def is_tradable_bar(open_px: float, high_px: float, low_px: float, close_px: float, volume: float) -> bool:
    """Reject missing, zero-volume, or upper/lower-circuit locked (high == low) sessions."""
    return (
        all(math.isfinite(x) and x > 0 for x in (open_px, high_px, low_px, close_px, volume))
        and high_px > low_px
        and low_px <= min(open_px, close_px)
        and high_px >= max(open_px, close_px)
    )


def conservative_stop_target_fill(
    bar_open: float,
    bar_high: float,
    bar_low: float,
    stop_px: float | None,
    target_px: float | None,
    is_entry_bar: bool = False,
) -> tuple[str | None, float | None]:
    """Conservative daily-bar sequencing: gaps fill at open; stop beats target if both hit."""
    if stop_px is not None and math.isfinite(stop_px) and stop_px > 0:
        if not is_entry_bar and bar_open <= stop_px:
            return 'stop_gap', bar_open
        if bar_low <= stop_px:
            return 'stop', stop_px
    if target_px is not None and math.isfinite(target_px) and target_px > 0:
        if not is_entry_bar and bar_open >= target_px:
            return 'target_gap', bar_open
        if bar_high >= target_px:
            return 'target', target_px
    return None, None
