"""Private, idempotent ALPHA refresh and experiment runner."""
import argparse
import fcntl
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

import duckdb
from archive import atomic, digest, stage
from quality import accept, connect, inspect, require
from study import study

HERE=Path(__file__).resolve().parent


def record(root, **fields):
    with (root/'experiments.jsonl').open('a') as file:
        file.write(json.dumps(dict(at=datetime.now(timezone.utc).isoformat(),**fields),allow_nan=False)+'\n')
        file.flush()
        os.fsync(file.fileno())


def run(root,mode):
    config=HERE/'protocol.json'
    p=json.loads(config.read_text())
    code={f.name:digest(f) for f in sorted(HERE.glob('*.py'))}
    common=dict(protocol=p,protocol_sha256=digest(config),code=code,engine=duckdb.__version__,
                python=sys.version.split()[0],mode=mode)
    try:
        if mode=='refresh':
            m=stage(root)
        elif mode=='verify':
            m=json.loads((root/'candidate.json').read_text())
        else:
            m=json.loads((root/'accepted.json').read_text())['manifest']
        common.update(revision=m['revision'])
        record(root,**common,state='started')
        with connect(root,m) as c:
            audit=inspect(c)
            if mode!='replay':
                accept(root,m,audit)
            else:
                # Gate replay too, even when cached bytes have not changed.
                require(audit==json.loads((root/'accepted.json').read_text())['audit'],'Audit mismatch')
            results=study(c,p)
            unresolved=c.sql("""SELECT s.d, s.sleeve,
              CASE WHEN x.isin IS NULL THEN 'absent EQ identifier' ELSE 'zero range' END reason,
              count(*) n FROM selected s JOIN daily e ON s.n+1=e.n AND e.isin=s.isin
              LEFT JOIN daily x ON s.n+10=x.n AND x.isin=s.isin
              WHERE e.tradable AND x.tradable IS NOT TRUE GROUP BY ALL ORDER BY 1,2""").fetchall()
        unresolved=[(str(d),s,k,n) for d,s,k,n in unresolved]
        decisions=[item['decision'] for group in results.values() for item in group]
        decision='insufficient' if 'insufficient' in decisions else 'reject' if 'reject' in decisions else 'replicate only'
        report=dict(**common,state='completed',audit={k:v for k,v in audit.items() if k!='session_counts'},
            days=len(audit['session_counts']),results=results,unresolved=unresolved,decision=decision)
        atomic(root/'research.json',report)
        record(root,**report)
        print('Data through',audit['last'],'|',p['id'],decision)
    except Exception as exc:
        record(root,**common,state='failed',error=type(exc).__name__,reason=str(exc).split('?')[0][:300])
        raise


if __name__=='__main__':
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('mode',choices=['refresh','verify','replay'])
    cli.add_argument('--private',type=Path,default=Path.home()/'.local/share/t1-alpha')
    args=cli.parse_args()
    os.umask(0o077)
    root=args.private.resolve()
    require(not root.is_relative_to(HERE.parent),'Keep data outside the public checkout')
    root.mkdir(mode=0o700,parents=True,exist_ok=True)
    with (root/'.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        run(root,args.mode)
