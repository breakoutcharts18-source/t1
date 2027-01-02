"""Serve only cached Market Lab assets. No app.boot, broker login or live threads."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
import secrets
import socket
import subprocess
import sys
import time
from urllib.parse import urlsplit
from common import DATA, HERE, LAB, OUT, ROOT, read, save, trusted_file

ADDRESS = ("127.0.0.1", 8810)
OWNER = OUT/"owner.json"


class Cache(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.headers.get("Host") not in ("127.0.0.1:8810", "localhost:8810"):
            return self.send_error(403)
        path = urlsplit(self.path).path
        if path in ("/", "/lab.html"):
            body = (ROOT/LAB/"web/lab.html").read_bytes()
            mime = "text/html"
        elif path in ("/api/lab/summary", "/api/lab/swing"):
            file = DATA/("lab_summary.json" if path.endswith("summary") else "swing_summary.json")
            body = file.read_bytes() if trusted_file(file, DATA) else b'{"error":"No cached summary"}'
            mime = "application/json"
        else:
            return self.send_error(404)
        self.send_response(200)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def serve(token):
    with ThreadingHTTPServer(ADDRESS, Cache) as server:
        server.timeout = .25
        save(OWNER, {"token": token, "pid": os.getpid()})
        while read(OWNER, {}).get("token") == token:
            server.handle_request()
        save(OUT/("stopped-" + token + ".json"), {"closed": True})


def start():
    with socket.socket() as s:
        s.settimeout(1)
        if s.connect_ex(ADDRESS) == 0:
            print("Port 8810 already in use. Existing service left untouched.")
            return
    token = secrets.token_hex(16)
    with (OUT/"service.log").open("ab") as log:
        p = subprocess.Popen([sys.executable, str(HERE/"service.py"), token],
                             stdout=log, stderr=log, stdin=subprocess.DEVNULL,
                             creationflags=0x08000000 if os.name == "nt" else 0,
                             start_new_session=os.name != "nt")
    for _ in range(100):
        if read(OWNER, {}).get("token") == token:
            print("Cached Market Lab summaries only at http://127.0.0.1:8810/lab.html")
            return
        if p.poll() is not None:
            break
        time.sleep(.05)
    raise RuntimeError("Service not ready. See .t1-research/service.log")


def stop():
    token = read(OWNER, {}).get("token")
    if not token:
        print("No owned service. Nothing stopped.")
        return
    save(OWNER, {})
    for _ in range(50):
        if (OUT/("stopped-" + token + ".json")).exists():
            print("Cached Market Lab service stopped.")
            return
        time.sleep(.05)
    print("Shutdown unconfirmed. No processes killed.")


if __name__ == "__main__":
    serve(sys.argv[1])
