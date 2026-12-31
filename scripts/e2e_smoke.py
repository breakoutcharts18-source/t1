#!/usr/bin/env python3
"""Playwright E2E smoke gate run against built _site/ before deploying to GitHub Pages.

Fails the deploy on any uncaught JS exception, console error, same-origin HTTP 4xx/5xx,
missing search index, broken route rendering, unhydrated baseline ratios, or horizontal
overflow on desktop (1280x720) / mobile (390x844).
"""
from __future__ import annotations

import csv
import functools
import http.server
import json
from pathlib import Path
import sys
import threading

from playwright.sync_api import sync_playwright


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args) -> None:
        pass


def start_server(site_dir: Path):
    handler = functools.partial(QuietHandler, directory=str(site_dir))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, f"http://127.0.0.1:{port}"


def check_new_listings(page, site_dir: Path) -> None:
    index = json.loads((site_dir / "eod/extra-index.json").read_text(encoding="utf-8"))
    eligible = {sym: m for sym, m in index["symbols"].items()
                if m.get("newListing") and not m.get("excluded") and m["series"] == "EQ"}
    assert eligible, "No verified EQ listings were published"
    assert all(0 < m["n"] < 274 and m["listingDate"] <= m["last"] == index["latest"]
               for m in eligible.values()), "A stale or long-history chart was marked new"

    page.locator("[data-rfilt='newlist']").click()
    page.locator("#smrToggleDrawer").click()
    for minimum in (0, 500):
        page.locator("#smrMinPrice").select_option(str(minimum))
        expected = {sym for sym, m in eligible.items() if m["close"] >= minimum}
        with page.expect_download() as download:
            page.locator("#smrCsv").click()
        with download.value.path().open(encoding="utf-8-sig", newline="") as exported:
            rows = list(csv.DictReader(exported))
        assert len(rows) == len(expected) and {r["Symbol"] for r in rows} == expected, (
            f"New Listings export diverged from eligible symbols at ₹{minimum}")
        assert all(float(r["Close"]) >= minimum and r["Name"] for r in rows), "Bad listing price or missing name"
        visible = page.locator("tr[data-pick]").evaluate_all("rows => rows.map(r => r.dataset.pick)")
        assert visible == [r["Symbol"] for r in rows[:60]], "New Listings table and CSV disagree"


def check_intraday(page, mobile=False):
    """Exercise the actual lazy route without relying on the time of day or upstream health."""
    url = "**/intraday-data/intraday.json"
    ref = dict(h=104, l=96, c=100, r1=110, s1=90, h4=104.4, l4=95.6,
               weekH4=106.6, daySum=210, weekSum=210)
    point = dict(t=570, first=570, c=111, prev=107, st13=None, st15=None)
    row = dict(open=100, five=point, three=point, bull=point, wave=point, bear=None)
    report = dict(schema="t1-intraday-v1", date="2025-01-07", previous="2025-01-06",
                  fetchedAt="2025-01-07T04:02:00Z", universe=2,
                  levels={"TEST-A": ref, "TEST-B": ref}, rows={"TEST-A": row})
    page.route(url, lambda route: route.fulfill(json=report, headers={"Access-Control-Allow-Origin": "*"}))
    if mobile:
        page.locator("#hubMoreBtn").click()
        page.locator('[data-mhub="intraday"]').click()
    else:
        page.locator('[data-hub="intraday"]').click()
    page.locator('[data-id-details="TEST-A"]').wait_for(timeout=10000)
    assert page.locator('.id-status [data-state="Historical"]').is_visible()
    page.locator('[data-id-mode="wave"]').click()
    page.locator('[data-id-details="TEST-A"]').click()
    assert "Supertrend" in page.locator(".id-st").inner_text()
    assert page.locator(".id-page").evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    page.locator('[data-id-mode="bear"]').click()
    assert page.locator(".id-empty").is_visible()
    page.get_by_role("button", name="All stocks", exact=True).click()
    assert page.locator("[data-id-details]").count() == 2
    page.locator("#idFind").fill("TEST-B")
    assert page.locator("[data-id-details]").count() == 1
    assert "No bar" in page.locator(".id-item").inner_text()
    page.unroute(url)
    print("Intraday historical data, rule traces, missing bars and screen filters passed", "mobile" if mobile else "desktop")


def main(argv: list[str]) -> int:
    site_dir = Path(argv[1] if len(argv) > 1 else "_site").resolve()
    assert (site_dir / "index.html").is_file(), f"Missing built index.html in {site_dir}"
    idx_path = site_dir / "data" / "search-index.json"
    assert idx_path.is_file(), f"Missing {idx_path}"
    idx_data = json.loads(idx_path.read_text(encoding="utf-8"))
    assert idx_data.get("schema") == "t1-search-index-v1" and idx_data.get("total", 0) > 500, "Invalid search index"

    server, base_url = start_server(site_dir)
    page_errors: list[str] = []
    console_errors: list[str] = []
    bad_responses: list[str] = []

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(viewport={"width": 1280, "height": 720})
            page = context.new_page()

            def on_page_error(exc):
                page_errors.append(str(exc))

            def on_console(msg):
                if msg.type == "error":
                    loc_url = (msg.location or {}).get("url") or ""
                    if (
                        loc_url.startswith("https://raw.githubusercontent.com/")
                        and any(f"status of {code}" in msg.text for code in (404, 429, 502, 503, 504))
                    ):
                        return
                    console_errors.append(f"{msg.text} [{loc_url}]" if loc_url else msg.text)

            def on_response(resp):
                if resp.url.startswith(base_url) and resp.status >= 400:
                    bad_responses.append(f"{resp.status} {resp.url}")

            page.on("pageerror", on_page_error)
            page.on("console", on_console)
            page.on("response", on_response)

            # A cold start must never publish demo metrics under the live close.
            page.add_init_script("""window.addEventListener('prices-active', () => {
                if (window.remoteSnapshot && window.BC) {
                    window.__sessionMismatch ||= BC.snapshot().latest !== remoteSnapshot.latest;
                }
            });""")
            # 1. Load Overview (#today) and wait for EOD sync + sectors
            page.goto(f"{base_url}/", wait_until="domcontentloaded", timeout=30000)
            page.wait_for_timeout(4500)
            body_text = page.inner_text("body")
            assert "Market Overview" in body_text or "EOD" in body_text, "Overview did not render"
            assert "Choose Sync to load prices." not in body_text, "Stale sync banner visible after EOD load"
            overflow_desktop = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
            assert overflow_desktop <= 16, f"Desktop horizontal overflow on Overview: {overflow_desktop}px"
            desk = page.locator("#t1SwingBoard")
            assert desk.is_visible(), "Missing swing desk"
            desk.locator(".sd-tabs [data-sd-tab=morning]").click()
            assert "Saved plans" in desk.inner_text(), "Morning review missing"
            desk.locator(".sd-tabs [data-sd-tab=live]").click()
            assert "Recent alerts" in desk.inner_text(), "Swing monitor missing"
            desk.locator(".sd-tabs [data-sd-tab=evening]").click()
            desk.locator("[data-sd-act=settings]").click()
            assert page.locator(".sd-dialog[open] input[name=heatPct]").is_visible(), "Risk rules missing"
            page.locator(".sd-dialog[open] [data-cancel]").click()
            assert page.locator("#bcLivePill").count() == 1, "Delayed live market pill (#bcLivePill) missing"
            page.locator("#bcLivePill").click()
            page.wait_for_timeout(300)
            assert page.locator("#bcLiveDialog[open]").count() == 1, "Delayed live dialog failed to open"
            assert "EOD stays intact" in page.inner_text("#bcLiveDialog"), "Delayed live dialog missing EOD disclosure"
            page.keyboard.press("Escape")
            page.wait_for_timeout(150)
            assert page.locator("#bcLiveDialog[open]").count() == 0, "Delayed live dialog did not close on Escape"
            assert page.locator("[data-tdtab='bulk']").count() == 1, "Overview Bulk Buys shortlist tab missing"
            assert page.locator("#tdBestOppsPanel").count() == 1, "Today Best Opportunities panel missing on cold start"
            assert page.locator("#tdBestOppsPanel").get_attribute("data-ap-status") in ("complete", "incomplete", "loading", "unavailable")
            today_top_syms = page.locator("#tdBestOppsPanel button[data-open]").evaluate_all("els => els.map(e => e.dataset.open)")
            page.locator("[data-tdtab='bulk']").click()
            page.wait_for_timeout(400)
            assert "Same-day round-trip flips" in page.inner_text("#hubView"), "Overview Bulk Buys disclosure missing"
            page.locator("#tdOpenAplus").click()
            page.wait_for_timeout(1200)
            assert page.locator("#smrExclEarly").count() == 1 and page.locator("#smrExclEarly").is_checked(), "Open A+ did not select Exclude Early Watch to match Today"
            if today_top_syms:
                radar_top_syms = page.locator("#hubView tr[data-pick]").evaluate_all("rows => rows.map(r => r.dataset.pick)")[:len(today_top_syms)]
                assert radar_top_syms == today_top_syms, f"Today vs Radar top-N order mismatch: today={today_top_syms} radar={radar_top_syms}"
            page.goto(f"{base_url}/#today", wait_until="domcontentloaded", timeout=30000)
            page.wait_for_timeout(800)

            # 2. Research & Filings Hub (#hub): deep dive, search, risk watch, ratios
            page.goto(f"{base_url}/#hub", wait_until="domcontentloaded", timeout=30000)
            page.wait_for_timeout(4500)
            hub_text = page.inner_text("#hubView")
            assert "Research & Filings Hub" in hub_text, "Research Hub missing"
            assert "Company Deep Dive" in hub_text, "Company Deep Dive missing"
            assert "Ownership, Deals & EPS" in hub_text, "Ownership, Deals & EPS tab missing"
            assert page.locator("#bcGlobalSearch").count() == 1, "Global search bar missing in Research Hub"
            assert "ratios)" in hub_text and "(0 ratios)" not in hub_text, "Baseline ratios did not hydrate in #hub"

            page.locator("#bcGlobalSearch").fill("TCS.NS")
            page.locator('.bc-gsearch-results [data-open="TCS"]').first.wait_for()
            page.locator("#bcGlobalClear").click()
            page.get_by_role("button", name="Ownership, Deals & EPS").click()
            page.wait_for_timeout(1200)
            assert "Risk Watch" in page.inner_text("#hubView"), "Risk Watch sub-tab missing in #hub"
            page.get_by_role("button", name="Risk Watch").first.click()
            page.wait_for_timeout(1000)

            # 3. ALPHA Lab (#alpha)
            page.goto(f"{base_url}/#alpha", wait_until="domcontentloaded", timeout=30000)
            page.wait_for_timeout(1500)
            alpha_text = page.inner_text("#hubView")
            assert "ALPHA · Regime & Multibagger Lab" in alpha_text, "ALPHA Lab did not render"
            assert page.locator("#alphaRiskDashboard").count() == 1, "ALPHA Risk Dashboard missing"
            assert page.locator("#alphaWeather").count() == 1, "ALPHA Market Weather panel missing"
            assert page.locator("#alphaAnalystBrief").count() == 1, "ALPHA Analyst Brief panel missing"
            assert page.locator("#alphaPaperBook").count() == 1, "ALPHA Auto-Paper Trade Book missing"
            assert page.locator("#bcAlphaOpen3BO").count() == 1, "3BO shortcut missing from Alpha"
            assert "alpha-lab.html" not in page.locator("#hubView").inner_html(), "Legacy alpha-lab.html link still present"

            # 3a. Swing Lab (#swinglab)
            page.goto(f"{base_url}/#swinglab", wait_until="domcontentloaded", timeout=30000)
            page.wait_for_timeout(1500)
            swing_text = page.inner_text("#hubView")
            assert "Swing Execution & VCP Radar" in swing_text, "Swing Lab did not render"
            assert page.locator("#swingRiskDashboard").count() == 1, "Swing Risk Dashboard missing"
            assert page.locator("#swingPreTrade").count() == 1, "Swing Before-Trade queue missing"
            assert "Qualified — Waiting for Capacity" in swing_text, "Swing 5-section Waiting for Capacity panel missing"
            assert "Regime Mixed (0% cap" not in swing_text, "Regression: false Mixed (0% cap) message detected in Swing Lab"
            # Reload check: Risk Dashboard remains stable across reload
            page.reload(wait_until="domcontentloaded", timeout=30000)
            page.wait_for_timeout(1500)
            assert page.locator("#swingRiskDashboard").count() == 1, "Swing Risk Dashboard missing after reload"

            # 4. 5-Pillar Equity Research Scanner (#genesis)
            page.goto(f"{base_url}/#genesis", wait_until="domcontentloaded", timeout=30000)
            page.wait_for_timeout(2000)
            gen_text = page.inner_text("#hubView")
            assert "5-Pillar Equity Research Scanner" in gen_text, "5-Pillar Scanner did not render"
            assert "2X Winner" not in gen_text, "Legacy SEBI-risky 2X Winner heading still visible"
            assert "No companies match the active filters." not in gen_text, "5-Pillar Scanner rendered empty default state"
            assert page.locator("#genNoRisk").count() == 1, "5-Pillar red-flag filter missing"
            assert page.locator("#genBulkOnly").count() == 1, "5-Pillar bulk buy filter missing"
            assert page.locator("#genCmpTop3").count() == 1, "5-Pillar Compare Top 3 button missing"

            # 4a. Smart Money Radar (#radar) Bulk Buys preset
            page.goto(f"{base_url}/#radar", wait_until="domcontentloaded", timeout=30000)
            page.wait_for_timeout(1500)
            assert page.locator("[data-rfilt='bulk']").count() == 1, "Radar Bulk Buys 30D preset missing"
            # 3BO must load the same dated EOD report and never leak unrelated stocks.
            bo = json.loads((site_dir / "eod" / "3bo.json").read_text(encoding="utf-8"))
            page.locator("[data-rfilt='3bo']").click()
            page.locator("[data-bo-copy]").wait_for(state="visible", timeout=15000)
            assert bo["latest"] in page.inner_text("#hubView"), "3BO EOD date missing"
            for mode in ("all", "pro"):
                page.locator(f"[data-bo-mode='{mode}']").click()
                allowed = {x["symbol"] for x in bo["rows"] if mode == "all" or x["pro"]}
                shown_list = page.locator("#hubView tr[data-pick]").evaluate_all(
                    "rows => rows.map(r => r.dataset.pick)")
                assert len(shown_list) == len(set(shown_list)), f"Duplicate {mode} 3BO rows: {shown_list}"
                assert set(shown_list) <= allowed, f"Unexpected {mode} 3BO rows: {set(shown_list) - allowed}"
                btn_txt = page.locator(f"[data-bo-mode='{mode}']").inner_text()
                expected_cnt = int(btn_txt.split("·")[-1].strip()) if "·" in btn_txt else len(allowed)
                assert len(shown_list) == min(expected_cnt, 60), f"3BO {mode} omitted rows: shown={len(shown_list)} expected={min(expected_cnt, 60)}"
                assert bool(shown_list) == page.locator("[data-bo-copy]").is_enabled()
                if shown_list:
                    with page.expect_download() as dl:
                        page.locator("#smrCsv").click()
                    with dl.value.path().open(encoding="utf-8-sig", newline="") as f:
                        csv_syms = [r["Symbol"] for r in csv.DictReader(f)]
                    assert csv_syms[:60] == shown_list, f"3BO {mode} CSV order diverged from table: csv={csv_syms[:10]} table={shown_list[:10]}"
                print(f"3BO {mode} exact-verified for {bo['latest']}, {len(shown_list)}/{expected_cnt} ordered rows")
            page.locator("[data-bo-research] summary").click()
            page.locator("[data-bo-research] table").wait_for(state="visible")
            page.locator("[data-rfilt='aplus']").click()

            assert not page.evaluate("!!window.__sessionMismatch"), "EOD activation published stale metrics"
            check_new_listings(page, site_dir)

            # The shortlist is independent of the active preset. A stale build may have no rows.
            page.locator("[data-rview='swing']").click()
            page.locator(".se-summary").wait_for()
            page.locator("[data-se-panel='rules']").click()
            assert "Two-quarter growth" in page.locator(".se-rules").inner_text()
            page.locator("[data-se-tab='Confirmed']").click()
            assert all(s == "Confirmed" for s in page.locator(".se-table td.se-stage").all_inner_texts())
            page.locator("[data-se-panel='trial']").click()
            assert "0.40%" in page.locator(".se-trial").inner_text()
            page.locator("[data-rview='discovery']").click()

            # 4b. Portfolio Risk X-Ray (#portfolio)
            page.goto(f"{base_url}/#portfolio", wait_until="domcontentloaded", timeout=30000)
            page.wait_for_timeout(1000)
            assert "Risk X-Ray" in page.inner_text("#hubView"), "Portfolio Risk X-Ray tab missing"
            page.get_by_role("button", name="Risk X-Ray").click()
            page.wait_for_timeout(600)

            # 4c. Screener & Alerts (#alerts) + Morning Briefing 2.0 (#briefing) + Compare 2.0 (#compare)
            page.goto(f"{base_url}/#alerts", wait_until="domcontentloaded", timeout=30000)
            page.wait_for_timeout(1000)
            assert page.locator("#rMaxRisk").count() == 1, "Alerts fundamental/risk filter missing"
            assert page.locator("#rBulkDays").count() == 1, "Alerts bulk window filter missing"
            assert page.locator("[data-scpick='builtin-bulk-30d']").count() == 1, "Alerts Bulk Buy Leaders (30D) preset missing"
            assert page.locator("[data-open-3bo]").count() == 1, "3BO shortcut missing from Alerts"
            page.goto(f"{base_url}/#briefing", wait_until="domcontentloaded", timeout=30000)
            page.wait_for_timeout(1200)
            br_text = page.inner_text("#hubView").lower()
            assert "market red-flag pulse" in br_text, "Briefing 2.0 Red-Flag Pulse missing"
            assert "high-conviction intersection" in br_text, "Briefing 2.0 High-Conviction Intersection missing"
            page.goto(f"{base_url}/#compare", wait_until="domcontentloaded", timeout=30000)
            page.wait_for_timeout(1000)
            cmp_text = page.inner_text("#hubView").lower()
            assert "red-flag risk score" in cmp_text, "Compare 2.0 Risk Score row missing"
            assert "valuation vs quality" in cmp_text, "Compare 2.0 Valuation vs Quality scatter missing"

            # 4d. Global Command Palette (Ctrl+K) indexed search
            page.keyboard.press("Control+k")
            page.wait_for_timeout(600)
            assert page.locator("#bcCmdDialog[open]").count() == 1, "Cmd+K palette failed to open"
            page.locator("#bcCmdInput").fill("Backup")
            page.wait_for_timeout(300)
            assert "Workspace Backup" in page.inner_text("#bcCmdList"), "Workspace backup action missing in Cmd+K"
            page.locator("#bcCmdInput").fill("TCS.NS")
            page.locator("#bcCmdList").get_by_text("TCS", exact=False).first.wait_for()
            page.keyboard.press("Escape")

            # 5. Chart Terminal: Events pin button & single-row Expand button at 1280px
            page.goto(f"{base_url}/#scan", wait_until="domcontentloaded", timeout=30000)
            page.wait_for_timeout(2000)
            assert page.locator("#xEvents").count() == 1, "Chart Events toggle button (#xEvents) missing"
            focus_box = page.locator("#xFocus").bounding_box()
            draw_box = page.locator("#xDraw").bounding_box()
            assert focus_box and draw_box and abs(focus_box["y"] - draw_box["y"]) < 10, "Expand chart button wrapped off toolbar row"
            assert focus_box["x"] + focus_box["width"] <= 1280, f"Expand chart button clipped off right edge at 1280px (right={focus_box['x'] + focus_box['width']:.1f}px)"

            # 6. Mobile viewport overflow check
            mobile = browser.new_context(viewport={"width": 390, "height": 844})
            mp = mobile.new_page()
            mp.on("pageerror", on_page_error)
            mp.on("console", on_console)
            mp.on("response", on_response)
            mp.goto(f"{base_url}/#today", wait_until="domcontentloaded", timeout=30000)
            mp.wait_for_timeout(3000)
            assert mp.locator("#t1SwingBoard .sd-tabs").is_visible(), "Missing mobile swing desk"
            assert mp.locator("#t1SwingBoard").evaluate("el => el.scrollWidth <= el.clientWidth + 1")
            overflow_mobile = mp.evaluate("document.documentElement.scrollWidth - window.innerWidth")
            assert overflow_mobile <= 20, f"Mobile horizontal overflow: {overflow_mobile}px"
            mp.goto(f"{base_url}/#swinglab", wait_until="domcontentloaded", timeout=30000)
            mp.wait_for_timeout(1500)
            assert mp.locator("#swingRiskDashboard").is_visible(), "Mobile Swing Risk Dashboard missing"
            overflow_sw_mobile = mp.evaluate("document.documentElement.scrollWidth - window.innerWidth")
            assert overflow_sw_mobile <= 20, f"Mobile Swing Lab overflow: {overflow_sw_mobile}px"

            check_intraday(page)
            check_intraday(mp, mobile=True)
            browser.close()
    finally:
        server.shutdown()

    failures = []
    if page_errors:
        failures.append(f"Page errors ({len(page_errors)}): " + " | ".join(page_errors[:5]))
    ignored_font_errs = 0
    if console_errors:
        # Ignore external GitHub raw errors only if offline, fail on same-origin or unexpected JS errors
        local_or_js = [e for e in console_errors if "fonts.googleapis.com" not in e and "fonts.gstatic.com" not in e]
        ignored_font_errs = len(console_errors) - len(local_or_js)
        if local_or_js:
            failures.append(f"Console errors ({len(local_or_js)}): " + " | ".join(local_or_js[:8]))
    if bad_responses:
        failures.append(f"Same-origin HTTP errors ({len(bad_responses)}): " + " | ".join(bad_responses[:8]))

    if failures:
        print("E2E SMOKE GATE FAILED:\n" + "\n".join(failures), file=sys.stderr)
        return 1

    print(f"E2E smoke gate PASSED: 0 page errors, 0 console errors ({ignored_font_errs} ignored font msgs), 0 same-origin HTTP errors, search-index={idx_data['total']} items.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
