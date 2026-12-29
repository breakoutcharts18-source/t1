"""Extended private ingestion for NSE delivery-% archives (2010-2026) and BE/BZ reconciliation."""
import json
import re
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from archive import META, atomic, digest, fetch


def fetch_delivery(root: Path, revision: str | None = None) -> dict:
    """Download and SHA-256 verify all annual NSE delivery Parquet files into private cache."""
    if revision is None:
        with urllib.request.urlopen(META, timeout=30) as f:
            meta = json.load(f)
        rev = meta['sha']
        siblings = meta['siblings']
    else:
        url = f'https://huggingface.co/api/datasets/tejhq/indian-markets/revision/{revision}?blobs=true'
        with urllib.request.urlopen(url, timeout=30) as f:
            meta = json.load(f)
        rev = meta['sha']
        siblings = meta['siblings']

    if not re.fullmatch('[a-f0-9]{40}', rev):
        raise ValueError('Invalid immutable revision')
    files = {x['rfilename']: x for x in siblings}
    pat = re.compile(r'delivery/nse/year=(\d{4})/nse_\1\.parquet')
    wanted = sorted(k for k in files if pat.fullmatch(k))
    if not wanted:
        raise ValueError('No NSE delivery partitions found')

    with ThreadPoolExecutor(max_workers=3) as pool:
        checks = dict(zip(wanted, pool.map(lambda p: fetch(root, rev, files[p]), wanted)))

    manifest = {'revision': rev, 'files': checks, 'provider_updated': meta.get('lastModified')}
    atomic(root / 'delivery_manifest.json', manifest)
    return manifest


def attach_delivery_view(con, root: Path) -> bool:
    """Register DuckDB view `delivery` if verified manifest exists."""
    mf_path = root / 'delivery_manifest.json'
    if not mf_path.exists():
        return False
    mf = json.loads(mf_path.read_text())
    paths = []
    for name, sha in sorted(mf['files'].items()):
        if not isinstance(sha, str) or not re.fullmatch('[a-f0-9]{64}', sha):
            raise ValueError('Invalid delivery fingerprint: ' + name)
        p = root / (sha + '.parquet')
        if not p.exists() or digest(p) != sha:
            raise ValueError('Corrupt delivery partition: ' + name)
        paths.append(str(p))
    con.read_parquet(paths, union_by_name=True).create_view('delivery')
    return True


def reconcile_series_and_thin_dates(con) -> dict:
    """Audit thin sessions (<500 EQ rows) and EQ->BE/BZ transitions inside prices_adjusted."""
    thin = con.execute("""
        SELECT date::VARCHAR, count(*) n FROM prices
        WHERE series='EQ' GROUP BY date HAVING count(*) < 500 ORDER BY date
    """).fetchall()
    switches = con.execute("""
        WITH seq AS (
          SELECT isin, date, series, lag(series) OVER(PARTITION BY isin ORDER BY date) prev_s
          FROM prices WHERE isin IS NOT NULL AND series IN ('EQ','BE','BZ') AND date < DATE '2024-01-01'
        )
        SELECT prev_s || '->' || series AS transition, count(*) n
        FROM seq WHERE prev_s IS NOT NULL AND prev_s <> series
        GROUP BY 1 ORDER BY 2 DESC
    """).fetchall()
    return {
        'thin_eq_dates': [{'date': d, 'eq_rows': int(n)} for d, n in thin],
        'series_transitions_pre2024': [{'transition': t, 'count': int(n)} for t, n in switches],
    }


if __name__ == '__main__':
    root = Path.home() / '.local/share/t1-alpha'
    accepted = json.loads((root / 'accepted.json').read_text())
    rev = accepted['manifest']['revision']
    mf = fetch_delivery(root, rev)
    print(f"Verified {len(mf['files'])} NSE delivery partitions at revision {rev}")
