"""Build and serve the personal terminal locally; never deploys to Pages."""
import argparse, functools, http.server, os, pathlib, shutil, subprocess, sys, tempfile
ROOT=pathlib.Path(__file__).resolve().parents[1]
def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--input',required=True,type=pathlib.Path,help='Private canonical snapshot from nse_ingest.py')
    p.add_argument('--minimum',type=int,default=1000)
    p.add_argument('--port',type=int,default=8765)
    a=p.parse_args()
    if a.minimum<1: p.error('Invalid minimum')
    with tempfile.TemporaryDirectory(prefix='breakouts-private-') as tmp:
        site=pathlib.Path(tmp)
        shutil.copyfile(ROOT/'index.html',site/'index.html')
        if (ROOT/'data').is_dir(): shutil.copytree(ROOT/'data',site/'data')
        subprocess.run(['node',str(ROOT/'scripts/build_eod.mjs'),str(ROOT/'index.html'),str(a.input.resolve()),str(site/'eod')],check=True,env=dict(os.environ,EOD_MIN_SYMBOLS=str(a.minimum)))
        for patch in ('apply_eod.py','apply_theme.py'):
            subprocess.run([sys.executable,str(ROOT/'scripts'/patch),str(site/'index.html')],check=True)
        handler=functools.partial(http.server.SimpleHTTPRequestHandler,directory=str(site))
        with http.server.ThreadingHTTPServer(('127.0.0.1',a.port),handler) as server:
            print('Private terminal: http://127.0.0.1:%d/'%a.port,flush=True)
            server.serve_forever()
if __name__=='__main__': main()
