"""Adaptive edge-deterioration and feature-drift monitor (Phase 9).

Flags HEALTHY / WATCH / REDUCE / SUSPEND recommendations only. Never auto-mutates production rules.
"""
import math
import statistics


def population_stability_index(baseline: list[float], recent: list[float], bins: int = 10) -> float:
    """PSI measuring feature distribution drift (>0.10 moderate, >0.25 significant)."""
    b = sorted(x for x in baseline if math.isfinite(x))
    r = [x for x in recent if math.isfinite(x)]
    if len(b) < 20 or len(r) < 20:
        return 0.0
    cuts = [b[int(len(b) * i / bins)] for i in range(1, bins)]

    def hist(vals):
        counts = [0] * bins
        for v in vals:
            idx = 0
            while idx < len(cuts) and v > cuts[idx]:
                idx += 1
            counts[idx] += 1
        probs = [max(c / len(vals), 1e-4) for c in counts]
        total = sum(probs)
        return [p / total for p in probs]

    bp, rp = hist(b), hist(r)
    return sum((p - q) * math.log(p / q) for p, q in zip(rp, bp))


def assess_strategy_health(
    baseline_rets: list[float],
    recent_rets: list[float],
    baseline_fail_rate: float | None = None,
    recent_fail_rate: float | None = None,
    max_hist_dd_pct: float | None = None,
    cur_dd_pct: float | None = None,
    feature_psi: float | None = None,
) -> dict:
    """Evaluate rolling degradation without overfitting to short-term noise."""
    flags = []
    score = 0

    b_clean = [x for x in baseline_rets if math.isfinite(x)]
    r_clean = [x for x in recent_rets if math.isfinite(x)]
    b_mu = statistics.mean(b_clean) if b_clean else 0.0
    b_sd = statistics.stdev(b_clean) if len(b_clean) > 1 else 0.0
    r_mu = statistics.mean(r_clean) if r_clean else 0.0
    r_sd = statistics.stdev(r_clean) if len(r_clean) > 1 else 0.0

    z = None
    if len(b_clean) >= 2 and len(r_clean) >= 20:
        se = math.sqrt((b_sd * b_sd) / len(b_clean) + (r_sd * r_sd) / len(r_clean))
        if se > 1e-9:
            z = (r_mu - b_mu) / se
            if z < -2.5:
                flags.append(f'Rolling expectancy sharply below baseline (z={z:.2f})')
                score += 2
            elif z < -1.5:
                flags.append(f'Rolling expectancy softening (z={z:.2f})')
                score += 1

    if baseline_fail_rate is not None and recent_fail_rate is not None:
        jump = recent_fail_rate - baseline_fail_rate
        if jump >= 0.15:
            flags.append(f'Breakout failure rate spiked +{jump*100:.1f} pp')
            score += 2
        elif jump >= 0.08:
            flags.append(f'Breakout failure rate rising +{jump*100:.1f} pp')
            score += 1

    if max_hist_dd_pct is not None and cur_dd_pct is not None and max_hist_dd_pct < 0:
        ratio = cur_dd_pct / max_hist_dd_pct
        if ratio >= 1.25:
            flags.append(f'Current drawdown exceeds 125% of historical max ({cur_dd_pct:.1f}% vs {max_hist_dd_pct:.1f}%)')
            score += 2
        elif ratio >= 0.9:
            flags.append(f'Drawdown approaching historical max ({cur_dd_pct:.1f}% vs {max_hist_dd_pct:.1f}%)')
            score += 1

    if feature_psi is not None:
        if feature_psi >= 0.25:
            flags.append(f'Significant feature drift (PSI={feature_psi:.2f})')
            score += 2
        elif feature_psi >= 0.10:
            flags.append(f'Moderate feature drift (PSI={feature_psi:.2f})')
            score += 1

    status = 'HEALTHY' if score == 0 else 'WATCH' if score <= 2 else 'REDUCE' if score <= 4 else 'SUSPEND'
    return {
        'status': status,
        'score': score,
        'expectancy_z': round(z, 3) if z is not None else None,
        'flags': flags,
        'auto_mutated': False,
    }
