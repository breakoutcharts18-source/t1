#!/usr/bin/env python3
"""Build rolling 8-quarter sharded Events & Catalysts store (Phases 2–4, static JSON).

Reads normalized filings from swappable adapters (EkDost mirror, NSE Fundamentals
Desk with IST `time` preserved, BSE concall index, plus explicit unavailable stubs),
carries forward prior shards to retain up to 8 fiscal quarters without a server DB,
deduplicates filings across NSE & BSE (keeping earliest dissemination timestamp),
chains revised filings via `replaces_id`, marks superseded rescheduled meetings,
adds SEBI LODR estimated/overdue upcoming dates and quarter completeness checklists,
and computes point-in-time sector/peer-adjusted catalyst assessments & unexplained moves.
"""
from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
from adapters import (
    IST,
    canonical_url_key,
    fiscal_quarter,
    shard_for_symbol,
    short_id,
    valid_date,
)
from adapters import concalls_adapter, ekdost_adapter, fundamentals_desk_adapter, unavailable_adapters
from catalyst_classifier import CATALYST_WORTHY_TYPES, EVENT_TYPE_LABELS, GROUP_LABELS
from catalyst_engine import CatalystEngine, extract_delivery_from_bhav_dir
from sebi_rules import (
    DEFAULT_CONFIG_PATH,
    TradingCalendar,
    build_estimated_upcoming_events,
    build_quarter_checklists,
    load_rules,
)

SCHEMA_SHARD = "t1-catalyst-shard-v1"
SCHEMA_INDEX = "t1-catalyst-index-v1"
SCHEMA_STATUS = "t1-catalyst-sources-v1"
SCHEMA_PILOT = "t1-catalyst-pilot-v1"
SCHEMA_UNEXPLAINED = "t1-catalyst-unexplained-v1"

EKDOST_BASE = "https://raw.githubusercontent.com/SandeepMandhan/ekdost-nse-data/main/"
DESK_BASE = "https://raw.githubusercontent.com/vs916491-maker/NSE-fundamentals-desk/main/site/data/"
RAW_SOURCE_PREFIXES = (
    "/SandeepMandhan/ekdost-nse-data/main/",
    "/vs916491-maker/NSE-fundamentals-desk/main/site/data/",
)
UA = "breakout-charts-t1/1.0 (+https://github.com/breakoutcharts18-source/t1)"

PILOT_10 = ["TCS", "INFY", "HDFCBANK", "RELIANCE", "DIVISLAB", "ROSSARI", "BAJFINANCE", "LT", "SUNPHARMA", "TMPV"]

SINGLETON_PER_QUARTER = frozenset({"results", "transcript", "presentation", "concall_audio", "shareholding"})
MEETING_TYPES = frozenset({"board_meeting_notice", "concall_schedule"})
_STOP_WORDS = frozenset(
    {
        "the", "and", "for", "with", "from", "that", "this", "under", "reg", "regulation",
        "sebi", "ltd", "limited", "india", "company", "notice", "update", "updates", "intimation",
        "filing", "exchange", "submission", "pursuant", "listing", "obligations", "disclosure",
    }
)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_OPENER = urllib.request.build_opener(NoRedirect())


def _safe_raw_url(url: str) -> bool:
    try:
        p = urllib.parse.urlparse(url)
        path = urllib.parse.unquote(p.path)
        return (
            p.scheme == "https"
            and p.hostname == "raw.githubusercontent.com"
            and not p.username
            and not p.password
            and not p.port
            and not p.query
            and not p.fragment
            and not any(part == ".." for part in path.split("/"))
            and any(path.startswith(prefix) for prefix in RAW_SOURCE_PREFIXES)
        )
    except ValueError:
        return False


def _fetch_bytes(url: str, timeout: int = 18, max_bytes: int = 28_000_000) -> bytes:
    if not _safe_raw_url(url):
        raise ValueError(f"Disallowed upstream URL: {url}")
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    for attempt in range(3):
        try:
            with _OPENER.open(req, timeout=timeout) as resp:
                if not _safe_raw_url(resp.geturl()):
                    raise ValueError("Redirected outside approved raw GitHub source")
                raw = resp.read(max_bytes + 1)
            break
        except (urllib.error.URLError, TimeoutError, ConnectionError) as exc:
            if attempt == 2 or (isinstance(exc, urllib.error.HTTPError) and exc.code not in (408, 429, 500, 502, 503, 504)):
                raise
            time.sleep(2 ** attempt)
    if len(raw) > max_bytes:
        raise ValueError(f"Payload too large: {url}")
    return raw


def _tokens(text: str) -> set[str]:
    words = re.findall(r"[a-z0-9]{3,}", str(text or "").lower())
    return {w for w in words if w not in _STOP_WORDS}


def _jaccard(a: set[str], b: set[str]) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def _date_diff_days(d1: str, d2: str) -> int:
    try:
        return abs((dt.date.fromisoformat(d1) - dt.date.fromisoformat(d2)).days)
    except ValueError:
        return 999


def _filing_sort_key(f: dict[str, Any]) -> tuple[str, str]:
    return (f.get("disseminated_at_ist") or f"{f.get('date_ist', '')}T99:99:99+05:30", f.get("id", ""))


def _earliest_time(filings: list[dict[str, Any]]) -> tuple[str, str | None, str | None]:
    """Return (date_ist, time_ist_or_none, disseminated_at_ist_or_none) preferring earliest real time."""
    with_ts = [f for f in filings if f.get("disseminated_at_ist") and f.get("time_ist")]
    if with_ts:
        pick = min(with_ts, key=lambda x: x["disseminated_at_ist"])
        return pick["date_ist"], pick["time_ist"], pick["disseminated_at_ist"]
    earliest_date = min(f["date_ist"] for f in filings if f.get("date_ist"))
    return earliest_date, None, None


def _dedupe_filings(raw_filings: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Collapse exact mirror duplicates while keeping distinct NSE vs BSE filings intact."""
    by_key: dict[str, dict[str, Any]] = {}
    for f in raw_filings:
        ex = f.get("exchange") or "NSE"
        url_k = canonical_url_key(f.get("url") or "")
        key = (
            f"{ex}|URL|{url_k}"
            if url_k
            else f"{ex}|TXT|{f.get('symbol')}|{f.get('date_ist')}|{f.get('category')}|{str(f.get('headline') or '')[:80].lower()}"
        )
        prev = by_key.get(key)
        if prev is None:
            by_key[key] = dict(f)
        else:
            prev_has_time = bool(prev.get("disseminated_at_ist"))
            cur_has_time = bool(f.get("disseminated_at_ist"))
            if (cur_has_time and not prev_has_time) or (
                cur_has_time == prev_has_time and len(f.get("summary") or "") > len(prev.get("summary") or "")
            ):
                merged = dict(f)
                if not merged.get("bse_code") and prev.get("bse_code"):
                    merged["bse_code"] = prev["bse_code"]
                if not merged.get("received_at_ist") and prev.get("received_at_ist"):
                    merged["received_at_ist"] = prev["received_at_ist"]
                if not merged.get("meta", {}).get("external_summary_url") and prev.get("meta", {}).get("external_summary_url"):
                    merged["meta"] = {**merged.get("meta", {}), **prev.get("meta", {})}
                by_key[key] = merged
            else:
                if not prev.get("received_at_ist") and f.get("received_at_ist"):
                    prev["received_at_ist"] = f["received_at_ist"]
                if not prev.get("bse_code") and f.get("bse_code"):
                    prev["bse_code"] = f["bse_code"]
    return list(by_key.values())


def build_company_events(company_id: str, filings: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Build normalized (filings, events) with mirror dedup, NSE+BSE merge, revision chain & reschedule superseding."""
    deduped = _dedupe_filings(filings)
    deduped.sort(key=_filing_sort_key)

    last_by_cat_q: dict[tuple[str, str], str] = {}
    for f in deduped:
        ck = (f["category"], f.get("fiscal_quarter") or "")
        if f.get("status_hint") == "revised" and ck in last_by_cat_q and not f.get("replaces_id"):
            f["replaces_id"] = last_by_cat_q[ck]
        last_by_cat_q[ck] = f["id"]

    groups: list[list[dict[str, Any]]] = []
    for f in deduped:
        f_toks = _tokens(f"{f.get('headline', '')} {f.get('summary', '')}")
        matched_group: list[dict[str, Any]] | None = None
        for g in groups:
            ref = g[0]
            if f["category"] != ref["category"]:
                continue
            if f.get("replaces_id") and any(x["id"] == f["replaces_id"] for x in g):
                matched_group = g
                break
            same_q = bool(f.get("fiscal_quarter") and f.get("fiscal_quarter") == ref.get("fiscal_quarter"))
            ddiff = _date_diff_days(f["date_ist"], ref["date_ist"])
            diff_exchange = all(x["exchange"] != f["exchange"] for x in g)
            if f.get("file_hash") and any(x.get("file_hash") == f["file_hash"] for x in g):
                matched_group = g
                break
            if diff_exchange and f["category"] in SINGLETON_PER_QUARTER and same_q and ddiff <= 3:
                matched_group = g
                break
            if diff_exchange and ddiff <= 1:
                ref_toks = _tokens(f"{ref.get('headline', '')} {ref.get('summary', '')}")
                if _jaccard(f_toks, ref_toks) >= 0.55:
                    matched_group = g
                    break
        if matched_group is not None:
            matched_group.append(f)
        else:
            groups.append([f])

    events: list[dict[str, Any]] = []
    for g in groups:
        g_sorted = sorted(g, key=_filing_sort_key)
        date_ist, time_ist, diss_ist = _earliest_time(g_sorted)
        primary = max(
            g_sorted,
            key=lambda x: (
                bool(x.get("meta", {}).get("external_summary_url")),
                bool(x.get("url")),
                len(x.get("summary") or ""),
            ),
        )
        exchanges = sorted({x["exchange"] for x in g_sorted})
        hints = {x.get("status_hint") for x in g_sorted}
        if "cancelled" in hints:
            status = "cancelled"
        elif "rescheduled" in hints:
            status = "rescheduled"
        else:
            status = "confirmed"

        ev_id = short_id(
            "EVT",
            company_id,
            primary["category"],
            primary.get("fiscal_quarter") or "",
            date_ist,
            g_sorted[0]["id"],
        )
        events.append({
            "event_id": ev_id,
            "company_id": company_id,
            "symbol": primary["symbol"],
            "type": primary["category"],
            "type_label": EVENT_TYPE_LABELS.get(primary["category"], primary["category"]),
            "group": primary["event_group"],
            "group_label": GROUP_LABELS.get(primary["event_group"], "Other"),
            "status": status,
            "date_ist": date_ist,
            "time_ist": time_ist,
            "event_time_ist": diss_ist,
            "received_at_ist": next((x.get("received_at_ist") for x in g_sorted if x.get("received_at_ist")), None),
            "ingested_at_utc": max((x.get("ingested_at_utc") or "" for x in g_sorted), default=""),
            "fiscal_quarter": primary.get("fiscal_quarter") or fiscal_quarter(date_ist),
            "headline": primary["headline"],
            "summary": primary["summary"],
            "primary_url": primary["url"],
            "exchanges": exchanges,
            "filing_ids": [x["id"] for x in g_sorted],
            "revision_count": sum(1 for x in g_sorted if x.get("replaces_id")),
            "is_catalyst": primary["category"] in CATALYST_WORTHY_TYPES,
            "superseded_by": None,
            "external_summary_url": next(
                (x.get("meta", {}).get("external_summary_url") for x in g_sorted if x.get("meta", {}).get("external_summary_url")),
                None,
            ),
            "summary_unverified_count": max((int(x.get("meta", {}).get("summary_unverified_count") or 0) for x in g_sorted), default=0),
            "sources": sorted({x["adapter"] for x in g_sorted}),
        })

    by_meeting_q: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for ev in events:
        if ev["type"] in MEETING_TYPES and ev["status"] != "cancelled":
            by_meeting_q.setdefault((ev["type"], ev["fiscal_quarter"]), []).append(ev)
    for m_list in by_meeting_q.values():
        if len(m_list) < 2:
            continue
        has_resched_hint = any(ev["status"] == "rescheduled" for ev in m_list)
        m_list.sort(key=lambda e: (e["date_ist"], e.get("event_time_ist") or "", e["event_id"]))
        if has_resched_hint or m_list[0]["type"] == "board_meeting_notice":
            latest = m_list[-1]
            if latest["status"] == "rescheduled":
                latest["status"] = "confirmed"
                latest["was_rescheduled"] = True
            for earlier in m_list[:-1]:
                if earlier["date_ist"] != latest["date_ist"] or earlier["status"] == "rescheduled":
                    earlier["status"] = "rescheduled"
                    earlier["superseded_by"] = latest["event_id"]

    events.sort(key=lambda e: (e["date_ist"], e.get("time_ist") or "", e["event_id"]), reverse=True)
    deduped.sort(key=lambda f: (f["date_ist"], f.get("time_ist") or "", f["id"]), reverse=True)
    return deduped, events


def _read_json(path: Path | None) -> dict[str, Any]:
    if not path or not path.is_file():
        return {}
    try:
        obj = json.loads(path.read_text(encoding="utf-8"))
        return obj if isinstance(obj, dict) else {}
    except (OSError, ValueError):
        return {}


def _atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)


def _quarter_rank(q_label: str) -> int:
    m = re.fullmatch(r"Q([1-4]) FY(\d\d)", str(q_label or ""))
    if not m:
        return 0
    return (2000 + int(m.group(2))) * 4 + int(m.group(1))


def _load_previous_filings(previous_dir: Path | None) -> dict[str, list[dict[str, Any]]]:
    if not previous_dir or not previous_dir.is_dir():
        return {}
    out: dict[str, list[dict[str, Any]]] = {}
    shards_dir = previous_dir / "shards"
    if not shards_dir.is_dir():
        return {}
    for p in shards_dir.glob("*.json"):
        doc = _read_json(p)
        cos = doc.get("companies")
        if not isinstance(cos, dict):
            continue
        for sym, block in cos.items():
            if isinstance(block, dict) and isinstance(block.get("filings"), list):
                out.setdefault(sym.upper(), []).extend(
                    [f for f in block["filings"] if isinstance(f, dict) and f.get("id")]
                )
    return out


def fetch_live_adapter_outputs(
    *,
    today: str,
    floor_date: str,
    concalls_path: Path | None,
    max_desk_days: int = 45,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    now_utc = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    statuses: list[dict[str, Any]] = []
    filings: list[dict[str, Any]] = []

    ekdost_updated = ""
    try:
        st = json.loads(_fetch_bytes(EKDOST_BASE + "status.json", timeout=10).decode("utf-8"))
        ekdost_updated = str(st.get("updated") or "")
    except Exception:
        pass

    try:
        ann_txt = _fetch_bytes(EKDOST_BASE + "announcements/ann.csv", timeout=24).decode("utf-8", "ignore")
        res = ekdost_adapter.parse_announcements_csv(
            ann_txt, floor_date=floor_date, today=today, ingested_at_utc=now_utc, source_updated=ekdost_updated
        )
        filings.extend(res["filings"])
        statuses.append({k: v for k, v in res.items() if k != "filings"})
    except Exception as exc:
        statuses.append({
            "adapter": ekdost_adapter.ADAPTER_NAME,
            "source_name": ekdost_adapter.SOURCE_NAME,
            "status": "error",
            "licence_status": ekdost_adapter.LICENCE_STATUS,
            "checked_at_utc": now_utc,
            "count": 0,
            "errors": [type(exc).__name__],
        })

    try:
        ev_txt = _fetch_bytes(EKDOST_BASE + "events/events.csv", timeout=18).decode("utf-8", "ignore")
        res_ev = ekdost_adapter.parse_events_csv(
            ev_txt, floor_date=floor_date, ingested_at_utc=now_utc, source_updated=ekdost_updated
        )
        filings.extend(res_ev["filings"])
        statuses.append({k: v for k, v in res_ev.items() if k != "filings"})
    except Exception as exc:
        statuses.append({
            "adapter": "ekdost_nse_events",
            "source_name": "EkDost NSE events (board/ex-date)",
            "status": "error",
            "licence_status": ekdost_adapter.LICENCE_STATUS,
            "checked_at_utc": now_utc,
            "count": 0,
            "errors": [type(exc).__name__],
        })

    desk_filings: list[dict[str, Any]] = []
    desk_errors: list[str] = []
    desk_updated = ""
    try:
        idx = json.loads(_fetch_bytes(DESK_BASE + "index.json", timeout=12).decode("utf-8"))
        desk_updated = str(idx.get("updated") or "")
        dates = sorted(
            {d for d in (idx.get("dates") or []) if valid_date(d) and floor_date <= d <= today},
            reverse=True,
        )[:max_desk_days]

        def fetch_day(d: str) -> list[dict[str, Any]]:
            doc = json.loads(_fetch_bytes(DESK_BASE + f"days/{d}.json", timeout=12).decode("utf-8"))
            return fundamentals_desk_adapter.parse_day_doc(doc, expected_date=d, today=today, ingested_at_utc=now_utc)

        with concurrent.futures.ThreadPoolExecutor(max_workers=5) as ex:
            futs = {ex.submit(fetch_day, d): d for d in dates}
            for f in concurrent.futures.as_completed(futs):
                try:
                    desk_filings.extend(f.result())
                except Exception as exc:
                    desk_errors.append(f"days/{futs[f]}: {type(exc).__name__}")
    except Exception as exc:
        desk_errors.append(f"index: {type(exc).__name__}")

    desk_res = fundamentals_desk_adapter.wrap_results(desk_filings, errors=desk_errors, source_updated=desk_updated)
    filings.extend(desk_res["filings"])
    statuses.append({k: v for k, v in desk_res.items() if k != "filings"})

    if concalls_path and concalls_path.is_file():
        cc_doc = _read_json(concalls_path)
        cc_res = concalls_adapter.parse_concall_index(cc_doc, floor_date=floor_date, today=today, ingested_at_utc=now_utc)
        filings.extend(cc_res["filings"])
        statuses.append({k: v for k, v in cc_res.items() if k != "filings"})

    for stub in unavailable_adapters.build_unavailable_statuses():
        statuses.append({k: v for k, v in stub.items() if k != "filings"})

    return filings, statuses


def _pick_next_event(events: list[dict[str, Any]], today: str) -> dict[str, Any] | None:
    today_d = dt.date.fromisoformat(today)
    upcoming = [
        e for e in events
        if e.get("status") in ("confirmed", "estimated", "overdue")
        and e.get("date_ist")
        and (e["date_ist"] >= today or e.get("status") == "overdue")
    ]
    if not upcoming:
        return None
    # Prefer confirmed upcoming over estimated; earliest date first
    upcoming.sort(key=lambda e: (e.get("status") == "estimated", e["date_ist"]))
    pick = upcoming[0]
    days_rem = (dt.date.fromisoformat(pick["date_ist"]) - today_d).days
    return {
        "event_id": pick["event_id"],
        "type_label": pick.get("type_label"),
        "headline": pick.get("headline"),
        "date_ist": pick["date_ist"],
        "status": pick["status"],
        "days_remaining": days_rem,
        "fiscal_quarter": pick.get("fiscal_quarter"),
    }


def _seed_xbrl_filings(
    fundamentals: dict[str, Any] | None,
    ingested_at_utc: str,
    only_symbols: set[str] | None = None,
) -> list[dict[str, Any]]:
    """Seed verified NSE XBRL results & shareholding filings so already-filed quarters never flag overdue."""
    if not isinstance(fundamentals, dict):
        return []
    from adapters import make_filing, parse_ist_datetime
    from sebi_rules import quarter_label_from_end

    out: list[dict[str, Any]] = []
    stmts = fundamentals.get("statements") or {}
    meta = fundamentals.get("meta") or {}
    holdings = fundamentals.get("h") or {}

    seen_res: set[tuple[str, str]] = set()
    for raw_sym, st in stmts.items():
        sym = str(raw_sym).upper()
        if only_symbols and sym not in only_symbols:
            continue
        if not isinstance(st, dict):
            continue
        qe = str(st.get("period_end") or "")
        fq = quarter_label_from_end(qe)
        if not fq:
            continue
        d_ist, t_ist, diss_ist = parse_ist_datetime(st.get("filed_at") or st.get("filed_date"))
        if not d_ist:
            continue
        basis = str(st.get("reporting_basis") or "Consolidated")
        xurl = str(st.get("xbrl_url") or "")
        out.append(make_filing(
            adapter="nse_xbrl_results",
            symbol=sym,
            exchange="NSE",
            source_id=f"xbrl:res:{sym}:{qe}:{basis}",
            category="results",
            event_group="results",
            headline=f"{fq} financial results ({basis}, NSE XBRL)",
            summary=f"Official NSE XBRL financial results for quarter ended {qe} ({basis}).",
            url=xurl,
            date_ist=d_ist,
            time_ist=t_ist,
            disseminated_at_ist=diss_ist,
            received_at_ist=None,
            ingested_at_utc=ingested_at_utc,
            status_hint="confirmed",
            fiscal_q=fq,
            meta={"basis": basis, "period_end": qe, "xbrl_seeded": True},
        ))
        seen_res.add((sym, fq))

    for raw_sym, m in meta.items():
        sym = str(raw_sym).upper()
        if only_symbols and sym not in only_symbols:
            continue
        if not isinstance(m, dict):
            continue
        qe = str(m.get("qe") or "")
        fq = quarter_label_from_end(qe)
        if not fq or (sym, fq) in seen_res:
            continue
        d_ist, t_ist, diss_ist = parse_ist_datetime(m.get("filed"))
        if not d_ist:
            continue
        basis = str(m.get("basis") or "Consolidated")
        out.append(make_filing(
            adapter="nse_xbrl_results",
            symbol=sym,
            exchange="NSE",
            source_id=f"xbrl:res:{sym}:{qe}:{basis}",
            category="results",
            event_group="results",
            headline=f"{fq} financial results ({basis}, NSE XBRL)",
            summary=f"Official NSE XBRL financial results for quarter ended {qe} ({basis}).",
            url=str(m.get("url") or ""),
            date_ist=d_ist,
            time_ist=t_ist,
            disseminated_at_ist=diss_ist,
            received_at_ist=None,
            ingested_at_utc=ingested_at_utc,
            status_hint="confirmed",
            fiscal_q=fq,
            meta={"basis": basis, "period_end": qe, "xbrl_seeded": True},
        ))

    for raw_sym, h_rows in holdings.items():
        sym = str(raw_sym).upper()
        if only_symbols and sym not in only_symbols:
            continue
        if not isinstance(h_rows, list):
            continue
        for r in h_rows[:4]:
            if not isinstance(r, list) or len(r) < 9:
                continue
            qe = str(r[0] or "")
            fq = quarter_label_from_end(qe)
            if not fq:
                continue
            d_ist, t_ist, diss_ist = parse_ist_datetime(r[8])
            if not d_ist:
                continue
            xurl = str(r[10]) if len(r) > 10 and r[10] else ""
            out.append(make_filing(
                adapter="nse_xbrl_shp",
                symbol=sym,
                exchange="NSE",
                source_id=f"xbrl:shp:{sym}:{qe}",
                category="shareholding",
                event_group="ownership",
                headline=f"{fq} shareholding pattern (NSE XBRL)",
                summary=f"Official NSE XBRL shareholding pattern as of {qe}.",
                url=xurl,
                date_ist=d_ist,
                time_ist=t_ist,
                disseminated_at_ist=diss_ist,
                received_at_ist=None,
                ingested_at_utc=ingested_at_utc,
                status_hint="confirmed",
                fiscal_q=fq,
                meta={"period_end": qe, "xbrl_seeded": True},
            ))
    return out


def build_store(
    *,
    companies_doc: dict[str, Any],
    incoming_filings: list[dict[str, Any]],
    source_statuses: list[dict[str, Any]],
    out_dir: Path,
    today: str,
    previous_dir: Path | None = None,
    max_quarters: int = 8,
    max_filings_per_company: int = 400,
    only_symbols: set[str] | None = None,
    rules: dict[str, Any] | None = None,
    eod_payload: dict[str, Any] | None = None,
    nifty500_doc: dict[str, Any] | None = None,
    delivery_map: dict[str, dict[str, float]] | None = None,
    fundamentals: dict[str, Any] | None = None,
) -> dict[str, Any]:
    now_utc = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    rules = rules or load_rules()
    calendar = TradingCalendar(rules)
    current_q_rank = _quarter_rank(fiscal_quarter(today))
    min_q_rank = current_q_rank - max_quarters + 1 if current_q_rank else 0

    co_by_sym: dict[str, dict[str, Any]] = {}
    alias_to_canon: dict[str, str] = {}
    peer_group_by_sym: dict[str, str] = {}
    for c in (companies_doc.get("companies") or []):
        sym = str(c.get("nse_symbol") or "").upper()
        if not sym:
            continue
        co_by_sym[sym] = c
        alias_to_canon[sym] = sym
        if c.get("peer_group_id"):
            peer_group_by_sym[sym] = c["peer_group_id"]
        for sh in (c.get("symbol_history") or []):
            old_s = str((sh or {}).get("symbol") or "").upper()
            if old_s and old_s not in alias_to_canon:
                alias_to_canon[old_s] = sym

    engine = CatalystEngine(
        rules=rules,
        calendar=calendar,
        eod_payload=eod_payload,
        nifty500_doc=nifty500_doc,
        delivery_map=delivery_map,
        peer_group_by_sym=peer_group_by_sym,
        fundamentals=fundamentals,
    )

    merged_by_sym = _load_previous_filings(previous_dir)
    all_incoming = list(incoming_filings) + _seed_xbrl_filings(fundamentals, now_utc, only_symbols=only_symbols)
    for f in all_incoming:
        raw_sym = str(f.get("symbol") or "").upper()
        canon_sym = alias_to_canon.get(raw_sym, raw_sym)
        if only_symbols and canon_sym not in only_symbols:
            continue
        item = dict(f)
        item["symbol"] = canon_sym
        merged_by_sym.setdefault(canon_sym, []).append(item)

    if only_symbols:
        merged_by_sym = {s: rows for s, rows in merged_by_sym.items() if s in only_symbols}

    shards: dict[str, dict[str, Any]] = {}
    index_events: list[dict[str, Any]] = []
    unexplained_all: list[dict[str, Any]] = []
    idx_floor = (dt.date.fromisoformat(today) - dt.timedelta(days=45)).isoformat()
    idx_ceil = (dt.date.fromisoformat(today) + dt.timedelta(days=90)).isoformat()

    total_filings = 0
    total_events = 0
    cross_ex_merged = 0
    rescheduled_count = 0
    reacted_count = 0
    overdue_count = 0

    for sym in sorted(merged_by_sym):
        co = co_by_sym.get(sym)
        cid = co["company_id"] if co else short_id("CMP", f"UNMAPPED:{sym}", length=8)
        board_type = (co.get("board_type") if co else "unknown") or "unknown"
        has_cc = bool(co.get("has_concall_history")) if co else False

        rows = [
            f
            for f in merged_by_sym[sym]
            if not min_q_rank or _quarter_rank(f.get("fiscal_quarter") or fiscal_quarter(f.get("date_ist", ""))) >= min_q_rank
        ]
        if not rows:
            continue
        deduped_filings, events = build_company_events(cid, rows)
        deduped_filings = deduped_filings[:max_filings_per_company]
        kept_ids = {f["id"] for f in deduped_filings}
        events = [e for e in events if any(fid in kept_ids for fid in e["filing_ids"])]

        # Phase 3: Add SEBI LODR estimated/overdue upcoming dates (never marked confirmed)
        est_events = build_estimated_upcoming_events(
            company_id=cid,
            symbol=sym,
            board_type=board_type,
            existing_events=events,
            today=today,
            rules=rules,
            calendar=calendar,
        )
        events.extend(est_events)

        # Phase 4: Catalyst math, abnormal returns, result surprise, one-off flag, unexplained moves
        latest_result, sym_unexplained = engine.assess_company_events(sym, events, today)
        unexplained_all.extend(sym_unexplained)

        # Phase 3: Quarter completeness checklist (uses assessment on results step!)
        checklists = build_quarter_checklists(
            events=events,
            has_concall_history=has_cc,
            board_type=board_type,
            today=today,
            rules=rules,
            calendar=calendar,
        )

        events.sort(key=lambda e: (e["date_ist"], e.get("time_ist") or "", e["event_id"]), reverse=True)
        next_ev = _pick_next_event(events, today)

        cross_ex_merged += sum(1 for e in events if len(e.get("exchanges") or []) > 1)
        rescheduled_count += sum(1 for e in events if e.get("status") == "rescheduled")
        overdue_count += sum(1 for e in events if e.get("status") == "overdue")
        reacted_count += sum(1 for e in events if (e.get("assessment") or {}).get("label") == "Reacted")
        total_filings += len(deduped_filings)
        total_events += len(events)

        sh_key = shard_for_symbol(sym)
        shards.setdefault(sh_key, {})[sym] = {
            "company_id": cid,
            "nse_symbol": sym,
            "bse_code": co.get("bse_code") if co else None,
            "board_type": board_type,
            "has_concall_history": has_cc,
            "next_event": next_ev,
            "latest_result": latest_result,
            "quarter_checklist": checklists,
            "unexplained_moves": sym_unexplained,
            "filings": deduped_filings,
            "events": events,
        }

        for ev in events:
            if idx_floor <= ev["date_ist"] <= idx_ceil or ev["status"] == "overdue":
                asmt = ev.get("assessment") or {}
                index_events.append({
                    "event_id": ev["event_id"],
                    "company_id": ev["company_id"],
                    "symbol": sym,
                    "type": ev["type"],
                    "type_label": ev["type_label"],
                    "group": ev["group"],
                    "status": ev["status"],
                    "date_ist": ev["date_ist"],
                    "time_ist": ev.get("time_ist"),
                    "ingested_at_utc": ev.get("ingested_at_utc") or now_utc,
                    "fiscal_quarter": ev["fiscal_quarter"],
                    "headline": ev["headline"],
                    "primary_url": ev.get("primary_url"),
                    "exchanges": ev.get("exchanges") or [],
                    "is_catalyst": ev.get("is_catalyst", False),
                    "catalyst_label": asmt.get("label"),
                    "ar_1d": asmt.get("ar_1d"),
                    "vol_ratio_20d": asmt.get("vol_ratio_20d"),
                    "z_score_1d": asmt.get("z_score_1d"),
                    "multi_cause_possible": bool(asmt.get("multi_cause_possible")),
                })

    _atomic_write_json(out_dir / "sebi-rules.json", rules)

    shards_out = out_dir / "shards"
    for sh_key, cos_map in sorted(shards.items()):
        _atomic_write_json(
            shards_out / f"{sh_key}.json",
            {
                "schema": SCHEMA_SHARD,
                "shard": sh_key,
                "generated_at_utc": now_utc,
                "rule_version": rules.get("catalyst_thresholds", {}).get("rule_version", "cat-v1"),
                "max_quarters": max_quarters,
                "company_count": len(cos_map),
                "companies": cos_map,
            },
        )

    index_events.sort(key=lambda e: (e["date_ist"], e.get("time_ist") or "", e["symbol"]), reverse=True)
    _atomic_write_json(
        out_dir / "events-index.json",
        {
            "schema": SCHEMA_INDEX,
            "generated_at_utc": now_utc,
            "window_start": idx_floor,
            "window_end": idx_ceil,
            "count": len(index_events[:8000]),
            "events": index_events[:8000],
        },
    )

    unexplained_all.sort(key=lambda x: (x["date_ist"], abs(x["z_score_1d"] or 0)), reverse=True)
    _atomic_write_json(
        out_dir / "unexplained-moves.json",
        {
            "schema": SCHEMA_UNEXPLAINED,
            "generated_at_utc": now_utc,
            "rule_version": rules.get("catalyst_thresholds", {}).get("rule_version", "cat-v1"),
            "count": len(unexplained_all[:250]),
            "moves": unexplained_all[:250],
        },
    )

    status_payload = {
        "schema": SCHEMA_STATUS,
        "generated_at_utc": now_utc,
        "rule_version": rules.get("catalyst_thresholds", {}).get("rule_version", "cat-v1"),
        "max_quarters": max_quarters,
        "companies_with_events": sum(len(v) for v in shards.values()),
        "total_filings": total_filings,
        "total_events": total_events,
        "cross_exchange_events": cross_ex_merged,
        "rescheduled_events": rescheduled_count,
        "overdue_events": overdue_count,
        "reacted_events": reacted_count,
        "unexplained_moves": len(unexplained_all),
        "eod_loaded": bool(eod_payload and eod_payload.get("data")),
        "delivery_symbols": len(delivery_map or {}),
        "sources": source_statuses,
    }
    _atomic_write_json(out_dir / "source-status.json", status_payload)

    pilot_rows = []
    for psym in PILOT_10:
        entry = shards.get(shard_for_symbol(psym), {}).get(psym)
        if not entry:
            pilot_rows.append({"symbol": psym, "filings": 0, "events": 0, "with_time_ist": 0, "cross_exchange": 0, "reacted": 0, "quarters": []})
            continue
        evs = entry["events"]
        pilot_rows.append({
            "symbol": psym,
            "company_id": entry["company_id"],
            "bse_code": entry["bse_code"],
            "filings": len(entry["filings"]),
            "events": len(evs),
            "with_time_ist": sum(1 for f in entry["filings"] if f.get("time_ist")),
            "cross_exchange": sum(1 for e in evs if len(e.get("exchanges") or []) > 1),
            "reacted": sum(1 for e in evs if (e.get("assessment") or {}).get("label") == "Reacted"),
            "quarters": sorted({e["fiscal_quarter"] for e in evs if e.get("fiscal_quarter")}, reverse=True)[:4],
        })
    _atomic_write_json(out_dir / "pilot-10-report.json", {"schema": SCHEMA_PILOT, "generated_at_utc": now_utc, "companies": pilot_rows})
    return status_payload


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--companies", type=Path, required=True)
    ap.add_argument("--concalls", type=Path)
    ap.add_argument("--previous-dir", type=Path)
    ap.add_argument("--eod-input", type=Path, help="Adjusted canonical EOD JSON (e.g. _site/eod-input.json)")
    ap.add_argument("--nifty500", type=Path, help="Benchmark Nifty 500 JSON (e.g. _site/eod/nifty500.json)")
    ap.add_argument("--bhav-dir", type=Path, help="Optional bhavcopy directory to extract DELIV_PER")
    ap.add_argument("--fundamentals", type=Path, help="live-fundamentals.json for XBRL result metrics")
    ap.add_argument("--rules", type=Path, default=DEFAULT_CONFIG_PATH)
    ap.add_argument("--out-dir", type=Path, required=True)
    ap.add_argument("--max-quarters", type=int, default=8)
    ap.add_argument("--max-desk-days", type=int, default=45)
    ap.add_argument("--symbols", default="")
    ap.add_argument("--fetch-live", action="store_true")
    args = ap.parse_args()

    today = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=5, minutes=30)).strftime("%Y-%m-%d")
    floor_date = (dt.date.fromisoformat(today) - dt.timedelta(days=190)).isoformat()
    companies_doc = _read_json(args.companies)
    only_syms = {s.strip().upper() for s in args.symbols.split(",") if s.strip()} if args.symbols else None
    rules = load_rules(args.rules)

    if args.fetch_live:
        incoming, statuses = fetch_live_adapter_outputs(
            today=today, floor_date=floor_date, concalls_path=args.concalls, max_desk_days=args.max_desk_days
        )
    else:
        incoming = []
        statuses = [{k: v for k, v in s.items() if k != "filings"} for s in unavailable_adapters.build_unavailable_statuses()]
        if args.concalls and args.concalls.is_file():
            now_utc = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
            cc_res = concalls_adapter.parse_concall_index(_read_json(args.concalls), floor_date=floor_date, today=today, ingested_at_utc=now_utc)
            incoming.extend(cc_res["filings"])
            statuses.append({k: v for k, v in cc_res.items() if k != "filings"})

    eod_payload = _read_json(args.eod_input) if args.eod_input else None
    nifty_doc = _read_json(args.nifty500) if args.nifty500 else None
    fund_doc = _read_json(args.fundamentals) if args.fundamentals else None
    deliv_map = extract_delivery_from_bhav_dir(args.bhav_dir) if args.bhav_dir else {}

    summary = build_store(
        companies_doc=companies_doc,
        incoming_filings=incoming,
        source_statuses=statuses,
        out_dir=args.out_dir,
        today=today,
        previous_dir=args.previous_dir,
        max_quarters=max(2, min(12, args.max_quarters)),
        only_symbols=only_syms,
        rules=rules,
        eod_payload=eod_payload,
        nifty500_doc=nifty_doc,
        delivery_map=deliv_map,
        fundamentals=fund_doc,
    )
    print(
        f"Catalysts store built: {summary['companies_with_events']} cos | "
        f"{summary['total_filings']} filings | {summary['total_events']} events | "
        f"cross-ex={summary['cross_exchange_events']} | reacted={summary['reacted_events']} | "
        f"overdue={summary['overdue_events']} | unexplained={summary['unexplained_moves']} | "
        f"deliv_syms={summary['delivery_symbols']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
