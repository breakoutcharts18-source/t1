"""Append-only, SHA-256 hash-chained prospective forward paper-trading ledger (Phase 7)."""
from datetime import datetime, timezone
import fcntl
import hashlib
import json
import os
from pathlib import Path


def _hash_entry(prev_hash: str, payload: dict) -> str:
    raw = prev_hash + '|' + json.dumps(payload, sort_keys=True, separators=(',', ':'), allow_nan=False)
    return hashlib.sha256(raw.encode('utf-8')).hexdigest()


def append_signal(ledger_path: Path, entry: dict) -> dict:
    """Append a pre-open prospective signal record with cryptographic chain link.

    Never overwrites or alters prior entries. Requires explicit strategy version,
    signal_date, symbol, setup, entry_rule, stop_rule, exit_rule, and market_regime.
    """
    required = ('strategy_version', 'signal_date', 'symbol', 'setup', 'market_regime', 'entry_rule', 'stop_rule', 'exit_rule')
    missing = [k for k in required if not entry.get(k)]
    if missing:
        raise ValueError(f'Missing required forward-ledger fields: {missing}')

    clean_entry = {k: v for k, v in entry.items() if k not in ('prev_hash', 'entry_hash')}
    ledger_path.parent.mkdir(parents=True, exist_ok=True)
    with ledger_path.open('a+', encoding='utf-8') as f:
        fcntl.flock(f.fileno(), fcntl.LOCK_EX)
        try:
            f.seek(0)
            lines = [ln for ln in f.read().splitlines() if ln.strip()]
            prev_hash = 'GENESIS'
            seq = 0
            if lines:
                last = json.loads(lines[-1])
                prev_hash = last['entry_hash']
                seq = int(last['seq']) + 1

            payload = {
                **clean_entry,
                'seq': seq,
                'recorded_at_utc': datetime.now(timezone.utc).isoformat(),
                'lane': 'forward-paper-only',
            }
            record = {**payload, 'prev_hash': prev_hash, 'entry_hash': _hash_entry(prev_hash, payload)}
            f.seek(0, os.SEEK_END)
            f.write(json.dumps(record, sort_keys=True, allow_nan=False) + '\n')
            f.flush()
            os.fsync(f.fileno())
            return record
        finally:
            fcntl.flock(f.fileno(), fcntl.LOCK_UN)


def verify_chain(ledger_path: Path) -> tuple[bool, int, str]:
    """Verify unbroken SHA-256 chain integrity across the entire forward ledger."""
    if not ledger_path.exists():
        return True, 0, 'empty'
    prev = 'GENESIS'
    count = 0
    for line in ledger_path.read_text(encoding='utf-8').splitlines():
        if not line.strip():
            continue
        row = json.loads(line)
        recorded_hash = row.pop('entry_hash', None)
        recorded_prev = row.pop('prev_hash', None)
        if recorded_prev != prev or row.get('seq') != count:
            return False, count, f'Chain break at seq {count}'
        expected = _hash_entry(prev, row)
        if recorded_hash != expected:
            return False, count, f'Hash mismatch at seq {count}'
        prev = recorded_hash
        count += 1
    return True, count, 'ok'
