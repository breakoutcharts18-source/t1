"""Statistical validation, multiple-testing corrections, and anti-overfitting utilities."""
import math
import random
import statistics


def _norm_cdf(x: float) -> float:
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def _norm_ppf(p: float) -> float:
    """Acklam-style inverse standard normal approximation (sufficient for DSR)."""
    if p <= 0.0:
        return -8.0
    if p >= 1.0:
        return 8.0
    a = [-39.6968302866538, 220.946098424521, -275.928510446969, 138.357751867269, -30.6647980661472, 2.50662827745924]
    b = [-54.4760987982241, 161.585836858041, -155.698979859887, 66.8013118877197, -13.2806815528857]
    c = [-0.00778489400243029, -0.322396458041136, -2.40075827716184, -2.54973253934373, 4.37466414146497, 2.93816398269878]
    d = [0.00778469570904146, 0.32246712907004, 2.445134137143, 3.75440866190742]
    plow, phigh = 0.02425, 1.0 - 0.02425
    if p < plow:
        q = math.sqrt(-2.0 * math.log(p))
        return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1.0)
    if p > phigh:
        q = math.sqrt(-2.0 * math.log(1.0 - p))
        return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1.0)
    q = p - 0.5
    r = q * q
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1.0)


def block_bootstrap_ci(values: list[float], block: int = 20, draws: int = 2000, seed: int = 1729, alpha: float = 0.05) -> tuple[float, float]:
    clean = [v for v in values if math.isfinite(v)]
    n = len(clean)
    if n < 2:
        val = clean[0] if n == 1 else float('nan')
        return (val, val)
    b = max(1, min(block, n))
    rng = random.Random(seed)
    means = []
    for _ in range(draws):
        sample = []
        while len(sample) < n:
            s = rng.randrange(n)
            sample.extend(clean[(s + i) % n] for i in range(b))
        means.append(sum(sample[:n]) / n)
    means.sort()
    lo_i = max(0, int(draws * (alpha / 2.0)))
    hi_i = min(draws - 1, int(draws * (1.0 - alpha / 2.0)) - 1)
    return (means[lo_i], means[hi_i])


def bh_fdr(p_values: list[float]) -> list[float]:
    """Benjamini-Hochberg adjusted q-values preserving original order."""
    m = len(p_values)
    if m == 0:
        return []
    indexed = sorted(enumerate(p_values), key=lambda x: x[1] if math.isfinite(x[1]) else 2.0)
    q_sorted = [1.0] * m
    prev = 1.0
    for rank_rev in range(m - 1, -1, -1):
        rank = rank_rev + 1
        p = indexed[rank_rev][1]
        val = min(prev, p * m / rank) if math.isfinite(p) else 1.0
        q_sorted[rank_rev] = max(0.0, min(1.0, val))
        prev = q_sorted[rank_rev]
    out = [1.0] * m
    for pos, (orig_i, _) in enumerate(indexed):
        out[orig_i] = q_sorted[pos]
    return out


def holm_bonferroni(p_values: list[float]) -> list[float]:
    m = len(p_values)
    if m == 0:
        return []
    indexed = sorted(enumerate(p_values), key=lambda x: x[1] if math.isfinite(x[1]) else 2.0)
    out = [1.0] * m
    running = 0.0
    for i, (orig_i, p) in enumerate(indexed):
        adj = (m - i) * p if math.isfinite(p) else 1.0
        running = max(running, adj)
        out[orig_i] = min(1.0, running)
    return out


def deflated_sharpe_ratio(returns: list[float], n_trials: int, annualize: float = 252.0) -> dict:
    """Bailey & Lopez de Prado (2014) Deflated Sharpe Ratio on daily return series."""
    clean = [r for r in returns if math.isfinite(r)]
    n = len(clean)
    if n < 30 or n_trials < 1:
        return {'sr_ann': 0.0, 'sr_star_ann': 0.0, 'dsr': 0.0, 'skew': 0.0, 'kurt': 3.0}
    mu = statistics.mean(clean)
    sd = statistics.stdev(clean)
    if sd <= 1e-12:
        return {'sr_ann': 0.0, 'sr_star_ann': 0.0, 'dsr': 0.0, 'skew': 0.0, 'kurt': 3.0}
    sr = mu / sd
    skew = sum(((r - mu) / sd) ** 3 for r in clean) / n
    kurt = sum(((r - mu) / sd) ** 4 for r in clean) / n
    gamma = 0.5772156649
    if n_trials == 1:
        sr_star = 0.0
    else:
        # Expected maximum of N standard normals scaled by single-trial Sharpe std ~ 1/sqrt(n)
        sr_var = 1.0 / max(1, n - 1)
        z_max = (1.0 - gamma) * _norm_ppf(1.0 - 1.0 / n_trials) + gamma * _norm_ppf(1.0 - 1.0 / (n_trials * math.e))
        sr_star = math.sqrt(sr_var) * z_max
    denom = math.sqrt(max(1e-9, 1.0 - skew * sr + ((kurt - 1.0) / 4.0) * sr * sr))
    z = (sr - sr_star) * math.sqrt(n - 1) / denom
    return {
        'sr_ann': sr * math.sqrt(annualize),
        'sr_star_ann': sr_star * math.sqrt(annualize),
        'dsr': _norm_cdf(z),
        'skew': skew,
        'kurt': kurt,
    }


def purged_splits(dates: list[str], n_folds: int = 4, embargo_days: int = 20) -> list[tuple[list[str], list[str]]]:
    """Chronological walk-forward folds with embargo buffer between train end and test start."""
    uniq = sorted(set(dates))
    m = len(uniq)
    if m < (n_folds + 1) * 10:
        return []
    step = m // (n_folds + 1)
    splits = []
    for k in range(1, n_folds + 1):
        test_start = k * step
        test_end = m if k == n_folds else (k + 1) * step
        train_end = max(0, test_start - embargo_days)
        if train_end >= 20 and test_end > test_start:
            splits.append((uniq[:train_end], uniq[test_start:test_end]))
    return splits


def two_sided_mean_pvalue(values: list[float], block: int = 10) -> float:
    """Normal/block-adjusted t-statistic two-sided p-value for H0: mean == 0."""
    clean = [v for v in values if math.isfinite(v)]
    n = len(clean)
    if n < 5:
        return 1.0
    mu = sum(clean) / n
    b = max(1, min(block, n // 3))
    full_end = (n // b) * b
    blocks = [sum(clean[i:i + b]) / b for i in range(0, full_end, b)]
    if len(blocks) < 3:
        return 1.0
    bm = sum(blocks) / len(blocks)
    var = sum((x - bm) ** 2 for x in blocks) / (len(blocks) - 1)
    se = math.sqrt(var / len(blocks))
    if se <= 1e-12:
        return 0.0 if mu != 0 else 1.0
    z = abs(mu / se)
    return max(0.0, min(1.0, 2.0 * (1.0 - _norm_cdf(z))))
