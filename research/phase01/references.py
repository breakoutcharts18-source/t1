"""Opt-in small public reference set. Never replace existing market or research files."""
import hashlib
from http.client import HTTPException
import os
import tempfile
from urllib.request import urlopen

from common import MARKET, OUT, digest, trusted_file
from reconcile import read_csv

REV = "39c346946372d5d2b9f0d8b4170f22409138ac48"
BASE = f"https://raw.githubusercontent.com/SandeepMandhan/ekdost-nse-data/{REV}/"
PINS = {
    "bhav/sec_bhavdata_full_23122026.csv": "cdaac215c32e991653fcc19202eacb656b72b48bfadc4a0bf57c4c6ea3ff693d",
    "bhav/sec_bhavdata_full_28122026.csv": "3f14c88a151e9bbe94e7f88468b85bfa0a5f90f4cc539681d4cafcf702ba700b",
    "bhav/sec_bhavdata_full_30122026.csv": "1bdc84239338849808f91cc2bdfd387b28f574c07079400915851ffd9a51c9f7",
    "meta/corpactions.csv": "24c7a95515d377585e6d5b12260ef6a8857b89929d671f7855abbe5985b7f0ef",
}


def acquire(name):
    pin = PINS[name]
    for base in (MARKET, OUT/"inputs"):
        p = base/name
        if p.exists() or p.is_symlink():
            if not trusted_file(p, base):
                return "unsafe_path"
            return "existing_pinned" if digest(p) == pin else "existing_other_local"
    if p.resolve() != p.absolute():
        return "unsafe_path"
    with urlopen(BASE+name, timeout=12) as resp:
        raw = resp.read(1024*1024)
    if hashlib.sha256(raw).hexdigest() != pin:
        return "rejected_digest"
    if name.startswith("bhav/"):
        day = name[-12:-4]
        read_csv(raw, f"{day[4:]}-{day[2:4]}-{day[:2]}")
    # Publish a fully verified file with exclusive creation, even if another writer races us.
    p.parent.mkdir(parents=True, exist_ok=True)
    temp = tempfile.NamedTemporaryFile(dir=p.parent, delete=False)
    try:
        with temp as f:
            f.write(raw)
        if os.name == "nt":
            os.rename(temp.name, p)  # Windows rejects an existing destination
        else:
            os.link(temp.name, p)
    finally:
        if os.path.exists(temp.name):
            os.unlink(temp.name)
    return "added_pinned"


def acquire_missing():
    result = {}
    for name in PINS:
        try:
            status = acquire(name)
        except (OSError, ValueError, HTTPException) as exc:
            status = type(exc).__name__
        result[name] = status
        print(name, status)
    return dict(mirror="SandeepMandhan/ekdost-nse-data", revision=REV, files=result)
