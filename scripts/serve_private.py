#!/usr/bin/env python3
"""Local private server: builds personal mode (TejHQ worker) into `_build_personal/` via build_app.mjs."""
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, '_build_personal')


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 4174
    res = subprocess.run(['node', os.path.join(ROOT, 'scripts', 'build_app.mjs'), OUT, '--mode', 'personal'], cwd=ROOT)
    if res.returncode != 0:
        sys.exit(res.returncode)

    handler = partial(SimpleHTTPRequestHandler, directory=OUT)
    srv = ThreadingHTTPServer(('127.0.0.1', port), handler)
    print(f'Serving Personal build at http://127.0.0.1:{port}')
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
