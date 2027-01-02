"""Private paths, deterministic fingerprints and atomic checkpoints. No downloads."""
import os
for key in ("OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "OMP_NUM_THREADS",
            "NUMEXPR_NUM_THREADS", "VECLIB_MAXIMUM_THREADS"):
    os.environ[key] = "1"

import hashlib
import json
import re
import subprocess
import sys
import tempfile
from datetime import datetime, timezone, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PARENT = Path(os.environ.get("T1_PARENT", ROOT)).resolve()
LAB = Path("local-companion/market-lab")
DATA = PARENT / LAB / "data"
MARKET = PARENT / "public-market"
OUT = ROOT / ".t1-research"
IST = timezone(timedelta(hours=5, minutes=30))
CUTOFF = "2024-01-01"
SYMBOL = re.compile(r"[A-Z0-9][A-Z0-9&._-]{0,39}")
TFS = {"1d": 0, "5m": 5, "60m": 60}
TRADES = {"swing_trades.pkl": "1d", "trades_5m.pkl": "5m", "trades_60m.pkl": "60m"}
sys.path.insert(0, str(ROOT / "alpha"))
sys.path.insert(0, str(ROOT / LAB))


def now():
    return datetime.now(IST).isoformat(timespec="seconds")


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def key(obj):
    return hashlib.sha256(json.dumps(obj, sort_keys=True, allow_nan=False).encode()).hexdigest()


def read(path, default=None):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default


def save(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", delete=False,
                                     dir=path.parent, suffix=".part") as file:
        tmp = Path(file.name)
        try:
            json.dump(obj, file, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        except BaseException:
            file.close()
            tmp.unlink(missing_ok=True)
            raise
    tmp.replace(path)


def source_id():
    files = [*HERE.glob("*.py"), *HERE.glob("*.cjs"), *HERE.glob("*.mjs"),
             HERE/"registry.json", ROOT/"data/sebi-rules.json"]
    return key({p.name: hashlib.sha256(p.read_text(encoding="utf-8").encode()).hexdigest()
                for p in files if p.exists()})


def git_head():
    return subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()


def trusted_file(path, base):
    return (path.is_file() and not path.is_symlink() and path.resolve() == path.absolute()
            and path.resolve().is_relative_to(base.resolve()))


def barpath(symbol, tf):
    if tf not in TFS or not SYMBOL.fullmatch(symbol) or ".." in symbol:
        raise ValueError("invalid symbol/timeframe")
    return DATA/"bars"/tf/(symbol + ".pkl")


def frame(path, *, trades=False):
    # Market Lab's own pandas pickles only. Never load an uploaded pickle or arbitrary path.
    import pandas as pd
    if not trusted_file(path, DATA) or path.stat().st_size > (384 if trades else 32)*1024**2:
        raise ValueError("non-local or oversized input")
    if trades:
        if path.name not in TRADES or path.parent != DATA:
            raise ValueError("unexpected trade file")
    elif barpath(path.stem, path.parent.name) != path:
        raise ValueError("unexpected bar file")
    df = pd.read_pickle(path)
    if not isinstance(df, pd.DataFrame) or df.empty or not df.columns.is_unique:
        raise ValueError("empty or invalid DataFrame")
    return df
