#!/usr/bin/env python3
"""Local dev server: builds the EOD site into `_build_local/` via build_app.mjs and serves it."""
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
import json
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, '_build_local')


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 4173
    res = subprocess.run(['node', os.path.join(ROOT, 'scripts', 'build_app.mjs'), OUT, '--mode', 'eod'], cwd=ROOT)
    if res.returncode != 0:
        sys.exit(res.returncode)

    if not os.path.exists(os.path.join(OUT, 'nse-health.json')):
        with open(os.path.join(OUT, 'nse-health.json'), 'w') as f:
            json.dump({'schema': 1, 'status': 'local', 'market_data_published': False, 'checked_at': '2026-01-01T00:00:00Z', 'steps': []}, f)

    handler = partial(SimpleHTTPRequestHandler, directory=OUT)
    srv = ThreadingHTTPServer(('127.0.0.1', port), handler)
    print(f'Serving EOD build at http://127.0.0.1:{port}')
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
