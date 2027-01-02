#!/usr/bin/env python3
"""Playwright full-module desktop (1280x720) & mobile (390x844) staging browser matrix.

Verifies every registered T1 module loads with zero pageerrors, captures DOM node counts,
localStorage bytes, Cache Storage buckets, horizontal overflow, and optional screenshots.
"""
from __future__ import annotations

import functools
import http.server
import json
from pathlib import Path
import sys
import threading

from playwright.sync_api import sync_playwright

ROUTES = [
    ("today", "#today"),
    ("radar", "#radar"),
    ("swinglab", "#swinglab"),
    ("alpha", "#alpha"),
    ("3bo", "#3bo"),
    ("intraday", "#intraday"),
    ("portfolio", "#portfolio"),
    ("alerts", "#alerts"),
    ("briefing", "#briefing"),
    ("compare", "#compare"),
    ("genesis", "#genesis"),
    ("groups", "#groups"),
    ("sectors", "#sectors"),
    ("flows", "#flows"),
    ("smartmoney", "#smartmoney"),
    ("hub", "#hub"),
    ("events", "#events"),
    ("datahealth", "#datahealth"),
    ("watchlist", "#watchlist"),
    ("brokers", "#brokers"),
    ("scan", "#scan"),
]


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args) -> None:
        pass


def run_viewport(browser, base_url: str, label: str, width: int, height: int, shot_dir: Path | None) -> list[dict]:
    ctx = browser.new_context(viewport={"width": width, "height": height})
    page = ctx.new_page()
    errors: list[str] = []
    http_errors: list[str] = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.on("response", lambda res: http_errors.append(f"{res.status} {res.url}") if res.url.startswith(base_url) and res.status >= 400 else None)

    results = []
    # Initial boot
    t_boot = page.evaluate("() => performance.now()") if page.url != "about:blank" else 0
    page.goto(base_url + "/#today", wait_until="domcontentloaded", timeout=30000)
    page.wait_for_timeout(1600)

    for name, h in ROUTES:
        errors.clear()
        http_errors.clear()
        t0 = page.evaluate("() => performance.now()")
        page.goto(f"{base_url}/{h}", wait_until="domcontentloaded", timeout=30000)
        page.wait_for_timeout(750)
        metrics = page.evaluate("""() => {
          const domNodes = document.querySelectorAll('*').length;
          const overflowX = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
          let lsBytes = 0;
          try {
            for (let i = 0; i < localStorage.length; i++) {
              const k = localStorage.key(i) || '';
              lsBytes += k.length + (localStorage.getItem(k) || '').length;
            }
          } catch {}
          const hub = document.getElementById('hubView');
          const hubTextLen = hub && !hub.hidden ? (hub.innerText || '').trim().length : 0;
          const scan = document.getElementById('scanView');
          const scanVisible = !!(scan && !scan.hidden && getComputedStyle(scan).display !== 'none');
          const dock = document.getElementById('bcMobileSyncDock');
          const hubBar = document.getElementById('hubBar');
          let dockGapPx = null;
          if (dock && hubBar && getComputedStyle(dock).display !== 'none') {
            dockGapPx = Math.round(hubBar.getBoundingClientRect().top - dock.getBoundingClientRect().bottom);
          }
          return {
            domNodes,
            overflowX: Math.round(overflowX),
            lsBytes,
            hubTextLen,
            scanVisible,
            dockGapPx,
            dtMs: Math.round(performance.now()),
          };
        }""")
        cache_keys = page.evaluate("() => ('caches' in window ? caches.keys() : Promise.resolve([]))")
        content_ok = metrics["hubTextLen"] > 40 or metrics["scanVisible"]
        row = {
            "viewport": label,
            "route": name,
            "hash": h,
            "domNodes": metrics["domNodes"],
            "overflowX": metrics["overflowX"],
            "lsBytes": metrics["lsBytes"],
            "cacheBuckets": len(cache_keys),
            "renderMs": max(0, int(metrics["dtMs"] - t0)),
            "contentOk": content_ok,
            "pageErrors": list(errors),
            "httpErrors": sorted(set(http_errors)),
            "dockGapPx": metrics["dockGapPx"],
            "passed": content_ok and not errors and not http_errors and metrics["overflowX"] <= 20 and (metrics["dockGapPx"] is None or metrics["dockGapPx"] >= 0),
        }
        results.append(row)
        if shot_dir and name in ("today", "swinglab", "alpha", "intraday", "scan"):
            page.screenshot(path=str(shot_dir / f"{label}_{name}.png"))
    ctx.close()
    return results


def main() -> int:
    site = Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/t1-v3-stage").resolve()
    out_json = Path(sys.argv[2] if len(sys.argv) > 2 else "evidence/v3/browser_matrix.json")
    shot_dir = Path(sys.argv[3]) if len(sys.argv) > 3 else None
    if shot_dir:
        shot_dir.mkdir(parents=True, exist_ok=True)
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(QuietHandler, directory=str(site)))
    port = srv.server_address[1]
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    try:
        base_url = f"http://127.0.0.1:{port}"
        with sync_playwright() as p:
            browser = p.chromium.launch()
            desktop = run_viewport(browser, base_url, "desktop", 1280, 720, shot_dir)
            mobile = run_viewport(browser, base_url, "mobile", 390, 844, shot_dir)
            browser.close()
        all_rows = desktop + mobile
        passed = sum(1 for r in all_rows if r["passed"])
        report = {
            "schema": "t1-browser-matrix-v1",
            "siteDir": str(site),
            "totalChecks": len(all_rows),
            "passed": passed,
            "failed": len(all_rows) - passed,
            "maxDomNodes": max(r["domNodes"] for r in all_rows),
            "maxLocalStorageBytes": max(r["lsBytes"] for r in all_rows),
            "rows": all_rows,
        }
        out_json.parent.mkdir(parents=True, exist_ok=True)
        out_json.write_text(json.dumps(report, indent=2), encoding="utf-8")
        print(f"BROWSER_MATRIX: {passed}/{len(all_rows)} passed (maxDOM={report['maxDomNodes']}, maxLS={report['maxLocalStorageBytes']}B)")
        for r in all_rows:
            if not r["passed"]:
                print(f"  WARN {r['viewport']} {r['route']}: content={r['contentOk']} ovf={r['overflowX']} dockGap={r['dockGapPx']} pageErr={r['pageErrors']} httpErr={r['httpErrors'][:3]}")
        return 0
    finally:
        srv.shutdown()


if __name__ == "__main__":
    raise SystemExit(main())
