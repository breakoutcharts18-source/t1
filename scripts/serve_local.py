"""Build the personal terminal from this folder and serve it on localhost. Never deploys anything.
Usage: python3 scripts/serve_local.py [--port 8765]
Without a price snapshot the page opens in its demo mode. For real data use serve_private.py --input <snapshot>."""
import argparse, functools, http.server, pathlib, shutil, subprocess, sys, tempfile
ROOT = pathlib.Path(__file__).resolve().parents[1]

def build(site):
    shutil.copyfile(ROOT / 'index.html', site / 'index.html')
    if (ROOT / 'data').is_dir():
        shutil.copytree(ROOT / 'data', site / 'data')
    subprocess.run([sys.executable, str(ROOT / 'scripts' / 'apply_theme.py'), str(site / 'index.html')], check=True)

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--port', type=int, default=8765)
    a = p.parse_args()
    with tempfile.TemporaryDirectory(prefix='breakouts-local-') as tmp:
        site = pathlib.Path(tmp)
        build(site)
        handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(site))
        with http.server.ThreadingHTTPServer(('127.0.0.1', a.port), handler) as server:
            print('Terminal: http://127.0.0.1:%d/   (Ctrl+C to stop)' % a.port, flush=True)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass

if __name__ == '__main__':
    main()
