"""Fetch private research inputs. A verified cache is NOT an accepted snapshot."""
import datetime as dt
import hashlib
import json
import os
import re
import shutil
import tempfile
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

SOURCE = 'https://huggingface.co/datasets/tejhq/indian-markets'
META = 'https://huggingface.co/api/datasets/tejhq/indian-markets/revision/main?blobs=true'


def digest(path):
    with path.open('rb') as file:
        return hashlib.file_digest(file, 'sha256').hexdigest()


def atomic(path, obj):
    tmp = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent,mode='w',delete=False) as f:
            tmp = Path(f.name)
            json.dump(obj,f,sort_keys=True,indent=2,allow_nan=False)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp,path)
    except BaseException:
        if tmp is not None:
            tmp.unlink(missing_ok=True)
        raise


def fetch(root, revision, item):
    name = item['rfilename']
    sha = item['lfs']['sha256']
    if not re.fullmatch('[a-f0-9]{64}',sha):
        raise ValueError('Invalid file fingerprint')
    out = root / (sha+'.parquet')
    if out.exists() and digest(out)==sha:
        return sha
    for attempt in range(3):
        tmp = None
        try:
            with tempfile.NamedTemporaryFile(dir=root,delete=False) as f:
                tmp = Path(f.name)
                with urllib.request.urlopen(f'{SOURCE}/resolve/{revision}/{name}?download=true',timeout=65) as stream:
                    shutil.copyfileobj(stream,f)
            if tmp.stat().st_size != item['size'] or digest(tmp)!=sha:
                raise ValueError('Integrity failure: '+name)
            os.replace(tmp,out)
            print('Verified',name,flush=True)
            return sha
        except (OSError, ValueError) as err:
            print(name, type(err).__name__,getattr(err,'code',''),flush=True)
            if attempt==2:
                raise
            time.sleep(2**attempt)
        finally:
            if tmp:
                tmp.unlink(missing_ok=True)


def prepare(root, meta):
    rev=meta['sha']
    if not re.fullmatch('[a-f0-9]{40}',rev):
        raise ValueError('Expected immutable revision')
    files={x['rfilename']:x for x in meta['siblings']}
    years=sorted(int(p[-12:-8]) for p in files if re.fullmatch(r'prices_adjusted/nse_[0-9]{4}\.parquet',p))
    if not years or years!=list(range(2010,years[-1]+1)):
        raise ValueError('Missing annual partitions')
    wanted=['universe/nse_liquid.parquet','symbol_history/nse.parquet']
    wanted.extend(f'{kind}/nse_{year}.parquet' for year in reversed(years) for kind in ['prices_adjusted','actions'])
    with ThreadPoolExecutor(max_workers=3) as pool:
        checks=dict(zip(wanted,pool.map(lambda p:fetch(root,rev,files[p]),wanted)))
    return dict(revision=rev,files=checks,source=SOURCE,provider_updated=meta['lastModified'])


def stage(root):
    with urllib.request.urlopen(META,timeout=30) as f:
        candidate=prepare(root,json.load(f))
    atomic(root/'candidate.json',candidate)
    return candidate
