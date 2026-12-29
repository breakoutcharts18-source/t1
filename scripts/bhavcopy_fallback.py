"""Stage one missing NSE full bhavcopy in the ephemeral GitHub Actions checkout.

Only published CSVs are read, never code from the mirrors. Both pinned copies
must agree and the previous closes must join the primary unadjusted history.
"""
import csv
import datetime as dt
import hashlib
import io
import json
import re
import subprocess
import urllib.request
from pathlib import Path

from prepare_eod import read_csv

MIRRORS = (
    ("gangavijay/nse-bhavcopy", "data/{filename}"),
    ("Manraj2023/nse-stock-analyzer-data", "bhavcopy-raw/manual/{filename}"),
    ("pratikm24/nse-delivery-mirror", "delivery/{iso}.csv"),
)
LIMIT = 2_000_000
COLUMNS = ("SYMBOL SERIES DATE1 PREV_CLOSE OPEN_PRICE HIGH_PRICE LOW_PRICE LAST_PRICE "
           "CLOSE_PRICE AVG_PRICE TTL_TRD_QNTY TURNOVER_LACS NO_OF_TRADES DELIV_QTY DELIV_PER").split()


def sessions(now):
    """Use the terminal's own IST cutoff, holiday list and special sessions."""
    script = """
      const swing = require('./swing_engine.js');
      const expected = swing.expected(new Date(process.argv[1]));
      const previous = swing.expected(new Date(expected + 'T00:00:00Z'));
      console.log(JSON.stringify([expected, previous]));
    """
    return json.loads(subprocess.check_output(
        ["node", "-e", script, now.isoformat()], cwd=Path(__file__).resolve().parent,
        text=True, timeout=10))


def published(repo, path):
    ref = subprocess.check_output(
        ["git", "ls-remote", "--exit-code", "https://github.com/" + repo + ".git", "refs/heads/main"],
        text=True, timeout=12).split()
    if len(ref) != 2 or not re.fullmatch(r"[a-f0-9]{40}", ref[0]):
        raise ValueError("Unpinned bhavcopy revision")
    return ref[0], raw_at(repo, ref[0], path)


def raw_at(repo, revision, path):
    """Read a data file at a pinned revision, including related index sessions."""
    if not re.fullmatch(r"[a-f0-9]{40}", revision):
        raise ValueError("Unpinned GitHub revision")
    if not isinstance(path, str) or not path or ".." in path.split("/") or "\\" in path or "?" in path or "#" in path or path.startswith("/"):
        raise ValueError("Unsafe archive path")
    url = f"https://raw.githubusercontent.com/{repo}/{revision}/{path}"
    class _NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl): return None
    with urllib.request.build_opener(_NoRedirect()).open(url, timeout=12) as response:
        if response.status != 200 or response.url != url:
            raise ValueError("Expected the pinned raw GitHub CSV")
        raw = response.read(LIMIT + 1)
    if not raw or len(raw) > LIMIT:
        raise ValueError("Unexpected market data file size")
    return raw


def filename(day):
    return f"sec_bhavdata_full_{dt.date.fromisoformat(day):%d%m%Y}.csv"


def verify(raw, day, previous, previous_day):
    rows = csv.reader(io.StringIO(raw.decode("utf-8-sig")), strict=True)
    if [v.strip() for v in next(rows, [])] != COLUMNS:
        raise ValueError("Not a full NSE bhavcopy")
    eq = 0
    for row in rows:
        if len(row) != len(COLUMNS) or dt.datetime.strptime(row[2].strip(), "%d-%b-%Y").date().isoformat() != day:
            raise ValueError("Wrong date or incomplete bhavcopy row")
        eq += row[1].strip().upper() == "EQ"
    prices = read_csv(raw, day, include_previous_close=True)
    prior = read_csv(previous, previous_day)
    shared = prices.keys() & prior.keys()
    if len(prices) != eq or len(shared) < 0.9 * len(prior):
        raise ValueError("Invalid EQ rows or insufficient overlap with last close")
    if any(prices[s][6] != prior[s][4] for s in shared):
        raise ValueError("Previous close differs from raw history")
    return len(prices), len(shared)


OFFICIAL_NSE_TEMPLATE = "https://nsearchives.nseindia.com/products/content/{filename}"
OFFICIAL_NSE_URL_RE = re.compile(
    r"https://nsearchives\.nseindia\.com/products/content/sec_bhavdata_full_\d{8}\.csv"
)


def fetch_official_nse(name):
    """Fetch the static public NSE full-bhavcopy CSV without following redirects."""
    if not re.fullmatch(r"sec_bhavdata_full_\d{8}\.csv", name):
        raise ValueError("Invalid bhavcopy filename")
    url = OFFICIAL_NSE_TEMPLATE.format(filename=name)
    req = urllib.request.Request(url, headers={
        "User-Agent": "Mozilla/5.0 (compatible; BreakoutCharts-EOD/1.0)",
        "Accept": "text/csv,*/*",
    })
    class _NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl): return None
    with urllib.request.build_opener(_NoRedirect()).open(req, timeout=15) as response:
        if response.status != 200 or response.url != url:
            raise ValueError(f"Expected official NSE CSV HTTP 200, got {response.status}")
        raw = response.read(LIMIT + 1)
    if not raw or len(raw) > LIMIT:
        raise ValueError("Unexpected official NSE CSV size")
    return url, raw


def supplement(root, now, fetch=published, official_fetch=None):
    """Never overwrite a published session or bridge a gap of several sessions."""
    bhav = root / "bhav"
    index_path = bhav / "index.json"
    index = json.loads(index_path.read_text(encoding="utf-8"))
    target, previous = sessions(now)
    if max(index["dates"]) != previous or target in index.get("holidays", []):
        return None
    name = filename(target)
    path = bhav / name
    if path.exists():
        return None
    seen_by_digest: dict[str, tuple[bytes, dict[str, str]]] = {}
    notes: list[str] = []
    matched_raw = None
    matched_sources = None
    official_url = None
    fetched_count = 0
    for repo, template in MIRRORS:
        relative = template.format(filename=name, iso=target)
        try:
            revision, raw = fetch(repo, relative)
        except (OSError, ValueError, subprocess.SubprocessError) as exc:
            notes.append(f"{repo}={type(exc).__name__}")
            continue
        if not re.fullmatch(r"[0-9a-f]{40}", revision):
            raise ValueError("Missing GitHub revision")
        fetched_count += 1
        source = {"repository": repo, "commit": revision, "path": relative}
        digest = hashlib.sha256(raw).hexdigest()
        notes.append(f"{repo}=ok({digest[:8]})")
        if digest in seen_by_digest and seen_by_digest[digest][0] == raw:
            matched_raw = raw
            matched_sources = [seen_by_digest[digest][1], source]
            break
        seen_by_digest[digest] = (raw, source)
    if matched_raw is None:
        use_official = official_fetch if official_fetch is not None else (fetch_official_nse if fetch is published else None)
        if use_official is not None:
            try:
                cand_url, cand_raw = use_official(name)
                if not OFFICIAL_NSE_URL_RE.fullmatch(str(cand_url or "")):
                    raise ValueError("Unexpected official NSE URL")
                matched_raw = cand_raw
                official_url = cand_url
                matched_sources = [{
                    "repository": "nsearchives.nseindia.com",
                    "url": cand_url,
                    "sha256": hashlib.sha256(cand_raw).hexdigest(),
                }]
            except (OSError, ValueError, subprocess.SubprocessError) as exc:
                notes.append(f"official_nse={type(exc).__name__}")
    if matched_raw is None:
        detail = ", ".join(notes)
        if fetched_count >= 2:
            raise ValueError(f"Published bhavcopies disagree ({detail})")
        raise ValueError(f"Only {fetched_count}/{len(MIRRORS)} mirrors ready for {target} ({detail})")
    raw = matched_raw
    sources = matched_sources
    count, matching = verify(raw, target, (bhav / filename(previous)).read_bytes(), previous)
    proof = {"session": target, "previous": previous, "sha256": hashlib.sha256(raw).hexdigest(),
             "eq_symbols": count, "matched_previous_closes": matching, "sources": sources,
             "official_refresh": bool(official_url), "official_url": official_url}
    index["dates"] = sorted(set(index["dates"]) | {target})
    index["t1_verified_close"] = proof
    # The index is the commit point. The picker also enumerates the directory,
    # so remove the new file if publishing the index fails.
    tmp = index_path.with_suffix(".next")
    tmp.write_text(json.dumps(index, separators=(",", ":")), encoding="utf-8")
    with path.open("xb") as output:
        try:
            output.write(raw)
            output.flush()
            tmp.replace(index_path)
        except OSError:
            path.unlink(missing_ok=True)
            raise
    origin = "official NSE CSV" if official_url else "GitHub bhavcopy"
    print(f"Cross-checked {origin} {target}: {count} EQ, {matching} previous closes, SHA256 {proof['sha256']}")
    return proof
