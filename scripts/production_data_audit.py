#!/usr/bin/env python3
"""Build a public, non-sensitive production data-quality manifest for T1."""
from __future__ import annotations
import datetime as dt
import json
import sys
from pathlib import Path
from typing import Any

IST = dt.timezone(dt.timedelta(hours=5, minutes=30))


def read_json(path: Path) -> dict[str, Any] | None:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else None
    except (OSError, ValueError, TypeError):
        return None


def quarter_end(day: dt.date) -> str:
    if day.month >= 10:
        return f"{day.year}-09-30"
    if day.month >= 7:
        return f"{day.year}-06-30"
    if day.month >= 4:
        return f"{day.year}-03-31"
    return f"{day.year - 1}-12-31"


def date_age(value: str, today: dt.date) -> int | None:
    try:
        return (today - dt.date.fromisoformat(value[:10])).days
    except (ValueError, TypeError):
        return None


def dataset(status: str, **fields: Any) -> dict[str, Any]:
    return {"status": status, **fields}


def audit(site: Path, now: dt.datetime | None = None) -> dict[str, Any]:
    now = now or dt.datetime.now(IST)
    today = now.date()
    data = site / "data"
    eod = site / "eod"
    items: dict[str, Any] = {}

    listing_dates = read_json(data / "listing-dates.json")
    if listing_dates:
        listing_source = listing_dates.get("source") or {}
        listing_terms = listing_source.get("termsStatus") or "not_assessed"
        items["nse_listing_dates"] = dataset(
            "healthy" if listing_terms == "verified" else "partial",
            as_of=listing_dates.get("asOfDate"), securities=listing_dates.get("count", 0),
            source=listing_source.get("provider", "NSE India"),
            sha256=listing_source.get("sha256"),
            terms_status=listing_terms,
            notes=["DATE OF LISTING is the NSE listing date; it is not necessarily the original IPO date.",
                   "Redistribution terms have not been independently assessed."])
    else:
        items["nse_listing_dates"] = dataset("unavailable", notes=["Official NSE EQUITY_L.csv listing-date feed missing or invalid."])

    pit_membership = read_json(data / "index-membership-history.json")
    if pit_membership and pit_membership.get("schema") == "t1-index-membership-pit-v1":
        pit_source = pit_membership.get("source") or {}
        pit_coverage = pit_membership.get("coverage") or {}
        nifty500 = pit_coverage.get("221") or {}
        items["index_membership_history"] = dataset(
            "partial",
            provider=pit_source.get("provider"),
            commit=pit_source.get("commit"),
            license=pit_source.get("license"),
            sha256=pit_source.get("sha256"),
            intervals=pit_membership.get("count", 0),
            indices=pit_membership.get("indexCount", 0),
            overlap_warnings=pit_membership.get("overlapWarnings", 0),
            nifty500_symbols=nifty500.get("symbols", 0),
            nifty500_intervals=nifty500.get("intervals", 0),
            nifty500_first=nifty500.get("firstEffectiveDate"),
            nifty500_last=nifty500.get("lastEffectiveDate"),
            notes=[pit_source.get("dataCaveat") or "Historical membership intervals require index-specific coverage review."])
    else:
        items["index_membership_history"] = dataset(
            "unavailable", notes=["CC0 point-in-time index membership archive missing or invalid."])

    historical_universe = read_json(data / "historical-universe-audit.json")
    if historical_universe and historical_universe.get("schema") == "t1-historical-universe-audit-v1":
        coverage = historical_universe.get("coverage") or {}
        sources = historical_universe.get("sources") or {}
        symbol_spans = sources.get("symbolSpans") or {}
        candidates = int(coverage.get("candidates") or 0)
        eligible = int(coverage.get("fullyEligible") or 0)
        items["historical_universe_guard"] = dataset(
            "healthy" if candidates and eligible == candidates else "partial",
            sessions=coverage.get("sessions", 0),
            candidates=candidates,
            identity_resolved=coverage.get("identityResolved", 0),
            membership_resolved=coverage.get("membershipResolved", 0),
            exact_price_resolved=coverage.get("priceResolved", 0),
            fully_eligible=eligible,
            eligible_pct=coverage.get("eligiblePct"),
            identity_span_provider=symbol_spans.get("repository"),
            identity_span_revision=symbol_spans.get("revision"),
            identity_span_license=symbol_spans.get("license"),
            identity_span_count=symbol_spans.get("spans"),
            identity_span_unique_isins=symbol_spans.get("uniqueIsins"),
            identity_span_first_date=symbol_spans.get("firstDate"),
            identity_span_latest_date=symbol_spans.get("latestDate"),
            rejection_reasons=coverage.get("reasonCounts", {}),
            notes=[
                "Strict fail-closed Nifty 500 sample requires dated ISIN identity, available PIT membership, exact-date prices, resolved corporate actions and verified adjustments.",
                "Legacy scanner, Groups/RRG/Matrix, breadth and performance outputs are not relabelled as survivorship-safe.",
            ])
    else:
        items["historical_universe_guard"] = dataset(
            "unavailable", notes=["Strict historical-universe consumer audit missing or invalid."])

    annual_eps = read_json(data / "annual-eps-history.json")
    if annual_eps and annual_eps.get("schema") == "t1-annual-eps-history-v1":
        annual_source = annual_eps.get("source") or {}
        items["annual_eps_history"] = dataset(
            "partial",
            provider=annual_source.get("provider"), commit=annual_source.get("commit"),
            license=annual_source.get("license"), as_of=annual_eps.get("asOfDate"),
            symbols=annual_eps.get("count", 0), source_files=annual_eps.get("sourceFiles", 0),
            parse_errors=annual_eps.get("parseErrors", 0),
            consolidated= (annual_eps.get("basisCounts") or {}).get("consolidated", 0),
            standalone= (annual_eps.get("basisCounts") or {}).get("standalone", 0),
            flagged_years_excluded=annual_source.get("flaggedYearsExcluded", 0),
            notes=[annual_source.get("dataCaveat") or "Annual report extraction is not audited; verify material values against issuer filings."])
    else:
        items["annual_eps_history"] = dataset("unavailable", notes=["Annual EPS history feed missing or invalid."])

    fundamentals = read_json(data / "live-fundamentals.json")
    if fundamentals:
        q_data = fundamentals.get("q") or {}
        h_data = fundamentals.get("h") or {}
        q_count = len(q_data)
        h_count = len(h_data)
        q_rows = [row for rows in q_data.values() if isinstance(rows, list) for row in rows if isinstance(row, list) and row]
        h_rows = [row for rows in h_data.values() if isinstance(rows, list) for row in rows if isinstance(row, list) and row]
        q_periods = sorted({str(row[0]) for row in q_rows if isinstance(row[0], str) and len(row[0]) == 10})
        h_periods = sorted({str(row[0]) for row in h_rows if isinstance(row[0], str) and len(row[0]) == 10})
        result_qe = str(fundamentals.get("results_qe") or "")
        holdings_qe = str(fundamentals.get("holdings_qe") or "")
        expected_qe = quarter_end(today)
        errors = len(fundamentals.get("errors") or [])
        status = "healthy"
        notes = []
        if not q_count or not h_count:
            status = "partial"
            notes.append("Quarterly results or ownership coverage is empty.")
        if result_qe < expected_qe or holdings_qe < expected_qe:
            status = "partial"
            notes.append(f"Latest completed quarter expected: {expected_qe}.")
        if errors:
            status = "partial"
            notes.append(f"{errors} upstream shard/period error(s).")
        items["fundamentals"] = dataset(
            status, source=fundamentals.get("source", "NSE XBRL"),
            results_symbols=q_count, results_as_of=result_qe or None,
            quarterly_records=len(q_rows), quarterly_periods=len(q_periods),
            ownership_symbols=h_count, ownership_as_of=holdings_qe or None,
            ownership_periods=len(h_periods),
            pledge_symbols=len(fundamentals.get("pledge") or {}),
            latest_filed=fundamentals.get("latest_filed") or None,
            errors=errors, notes=notes)
    else:
        items["fundamentals"] = dataset("unavailable", notes=["live-fundamentals.json missing or invalid."])

    events = read_json(data / "live-events.json")
    if events:
        ev_age = date_age(str(events.get("latest_date") or ""), today)
        errors = len(events.get("errors") or [])
        status = "healthy" if events.get("count", 0) and ev_age is not None and 0 <= ev_age <= 7 and not errors else "partial"
        items["corporate_events"] = dataset(
            status, count=events.get("count", 0), latest_date=events.get("latest_date") or None,
            age_days=ev_age, errors=errors,
            notes=[] if status == "healthy" else ["Event feed is empty, old, or has source errors."])
    else:
        items["corporate_events"] = dataset("unavailable", notes=["live-events.json missing or invalid."])

    cat_status = read_json(data / "catalysts" / "source-status.json")
    if cat_status and cat_status.get("schema") == "t1-catalyst-sources-v1":
        cat_cos = int(cat_status.get("companies_with_events") or 0)
        cat_evs = int(cat_status.get("total_events") or 0)
        items["events_catalysts"] = dataset(
            "healthy" if cat_cos > 0 and cat_evs > 0 else "partial",
            companies=cat_cos,
            filings=int(cat_status.get("total_filings") or 0),
            events=cat_evs,
            cross_exchange=int(cat_status.get("cross_exchange_events") or 0),
            reacted=int(cat_status.get("reacted_events") or 0),
            overdue=int(cat_status.get("overdue_events") or 0),
            unexplained_moves=int(cat_status.get("unexplained_moves") or 0),
            rule_version=cat_status.get("rule_version"),
            delivery_symbols=int(cat_status.get("delivery_symbols") or 0),
            notes=["Computed peer-basket / Nifty 500 AR used; no licensed consensus estimates."],
        )
    else:
        items["events_catalysts"] = dataset("unavailable", notes=["data/catalysts/source-status.json not yet built."])

    calls = read_json(data / "concall-index.json")
    if calls:
        companies = calls.get("companies") or {}
        rows = [call for company_calls in companies.values() if isinstance(company_calls, list)
                for call in company_calls if isinstance(call, dict)]
        summary_links = sum(bool(x.get("note_url")) for x in rows)
        official_filing_links = sum(bool(x.get("file") and x.get("code")) for x in rows)
        unlinked = max(0, len(rows) - summary_links)
        ai_status = (calls.get("ai_status") or {}).get("status", "not_used")
        mode = calls.get("summary_mode", "unknown")
        status = "healthy" if companies and summary_links > 0 and unlinked == 0 and mode == "external_published_only" else "partial"
        notes = []
        if unlinked:
            notes.append(f"{unlinked} call item(s) have no published provider-summary link yet; official filing links remain available.")
        if mode != "external_published_only":
            notes.append("Concall feed is not confirmed as external-provider-only.")
        items["concalls"] = dataset(status, companies=len(companies), call_items=len(rows),
                                    published_summary_links=summary_links,
                                    official_filing_links=official_filing_links,
                                    unlinked_call_items=unlinked,
                                    summary_mode=mode, summary_providers=calls.get("summary_providers", []),
                                    ai_status=ai_status, checked_at=calls.get("checked"), notes=notes)
    else:
        items["concalls"] = dataset("unavailable", notes=["concall-index.json missing or invalid."])

    daily_flows = read_json(data / "fii-dii-activity.json")
    if daily_flows:
        flow_age = date_age(str(daily_flows.get("latest_date") or ""), today)
        flow_status = daily_flows.get("status")
        status = "healthy" if flow_status == "available" and flow_age is not None and 0 <= flow_age <= 7 else "stale" if flow_age is not None and flow_age > 7 else "partial" if flow_status in ("stale", "partial") else "unavailable"
        latest_row = next((x for x in (daily_flows.get("rows") or []) if x.get("date") == daily_flows.get("latest_date")), {})
        flow_notes = []
        legacy_rows = ((daily_flows.get("source_provenance") or {}).get("legacy_history_rows") or 0)
        if legacy_rows:
            flow_notes.append(f"{legacy_rows} older FII/DII sessions were retained from T1's previous published archive and have not been revalidated against the current GitHub provider.")
        if status != "healthy":
            flow_notes.append("Current GitHub FII/DII source is partial, stale, or unavailable.")
        items["institutional_flows"] = dataset(status, latest_date=daily_flows.get("latest_date"),
            source_latest_date=daily_flows.get("source_latest_date"),
            age_days=flow_age, sessions=daily_flows.get("count", 0),
            fii_net_cr=latest_row.get("fii_net_cr"), dii_net_cr=latest_row.get("dii_net_cr"),
            source=daily_flows.get("source"), source_provenance=daily_flows.get("source_provenance"),
            notes=flow_notes)
    else:
        items["institutional_flows"] = dataset("unavailable", notes=["Daily NSE FII/DII cash activity file missing."])

    deals = read_json(data / "live-deals.json")
    if deals:
        sources = deals.get("sources") or {}
        nse = sources.get("NSE") or {}
        bse = sources.get("BSE") or {}
        nse_st = str(nse.get("status") or "")
        status = "healthy" if nse_st.startswith("verified") and bse.get("status") == "verified" else "partial"
        notes = []
        if not nse_st.startswith("verified"):
            notes.append("NSE bulk/block deal source is not verified.")
        if bse.get("status") != "verified":
            notes.append("BSE daily bulk/block deal source unavailable.")
        items["deals"] = dataset(status, count=deals.get("count", 0),
                                 window_start=deals.get("window_start"), window_end=deals.get("window_end"),
                                 nse_status=nse.get("status"), nse_rows=nse.get("rows", 0),
                                 bse_status=bse.get("status"), bse_rows=bse.get("rows", 0),
                                 classification=deals.get("classification"), notes=notes)
    else:
        items["deals"] = dataset("unavailable", notes=["live-deals.json missing or invalid."])

    radar = read_json(eod / "radar.json")
    radar_latest = (radar or {}).get("latest")
    groups = read_json(eod / "groups.json")
    breadth = read_json(eod / "breadth.json")
    health = read_json(eod / "market-health.json")
    scan = read_json(eod / "scan.json")
    if radar:
        age = date_age(str(radar.get("latest") or ""), today)
        adj = radar.get("adjustment") or {}
        eod_provenance = radar.get("provenance") or {}
        eod_terms = eod_provenance.get("history_source_terms_status") or "not_assessed"
        unresolved = adj.get("unresolved_events", 0)
        eod_notes = []
        if age is None or age < 0 or age > 4:
            eod_notes.append("EOD session is older than four calendar days or dated in the future.")
        if eod_terms != "verified":
            eod_notes.append(eod_provenance.get("history_source_terms_note") or "EOD source redistribution terms have not been verified.")
        items["eod_radar"] = dataset(
            "stale" if age is None or age < 0 or age > 4 else "healthy" if eod_terms == "verified" else "partial",
            latest=radar.get("latest"), age_days=age, symbols=radar.get("count", 0),
            adjusted=radar.get("adjusted"), source=eod_provenance.get("history_source"),
            source_commit=eod_provenance.get("history_source_commit"),
            source_terms_status=eod_terms,
            corporate_actions_received=adj.get("events_received"),
            corporate_actions_unique=adj.get("events_unique"),
            corporate_actions_applied=adj.get("events_applied"),
            corporate_actions_unresolved=unresolved, notes=eod_notes)
        coverage_complete = adj.get("source_coverage_complete") is True
        ca_notes = []
        if unresolved:
            ca_notes.append("Unresolved corporate actions are excluded from adjusted-history certainty.")
        if not coverage_complete:
            ca_notes.append(adj.get("source_coverage_note") or "Corporate-action source coverage is explicitly partial; missing event types are not assumed absent.")
        items["corporate_actions"] = dataset(
            "healthy" if not unresolved and coverage_complete else "partial",
            received=adj.get("events_received"), unique=adj.get("events_unique"),
            applied=adj.get("events_applied"), unresolved=unresolved,
            source=adj.get("source"), source_commit=adj.get("source_commit"),
            source_coverage_complete=coverage_complete,
            source_coverage_scope=adj.get("source_coverage_scope", []),
            source_coverage_excluded_types=adj.get("source_coverage_excluded_types", []),
            notes=ca_notes)
    else:
        items["eod_radar"] = dataset("unavailable", notes=["eod/radar.json missing or invalid."])
        items["corporate_actions"] = dataset("unavailable", notes=["Corporate-action adjustment metadata missing."])

    study = read_json(data / "forward.json")
    if study:
        gaps = study.get("sourceGaps") or []
        transition = study.get("sourceTransition")
        ranked = study.get("ranked")
        ranking_target = study.get("rankingTarget", 500)
        ranking_partial = isinstance(ranked, int) and ranked < ranking_target
        study_notes = []
        if gaps:
            study_notes.append("One or more special sessions are absent from the GitHub EOD mirror; affected symbol histories are segmented and no direct data is fetched.")
        if transition:
            study_notes.append(transition.get("reason") or "Legacy study provenance was retained during migration to GitHub-only EOD data.")
        if ranking_partial:
            study_notes.append(f"Historical ranking coverage is {ranked}/{ranking_target}; only stocks with sufficient continuous price history are ranked.")
        if study.get("retained"):
            study_notes.append(study.get("retainedReason") or "The last verified study was retained because current published data did not support a safe refresh.")
        items["historical_study"] = dataset(
            "partial" if gaps or transition or ranking_partial or study.get("retained") else "healthy", latest=study.get("end"),
            source_type=study.get("sourceType"), source_provider=study.get("sourceProvider"),
            source_commit=study.get("sourceCommit"), source_transition=transition,
            ranked=ranked, ranking_target=ranking_target, ranking_coverage_pct=study.get("rankingCoveragePct"),
            retained=bool(study.get("retained")), retained_reason=study.get("retainedReason"),
            sessions=study.get("sessions"), source_gaps=gaps, notes=study_notes)
    else:
        items["historical_study"] = dataset("unavailable", notes=["Dated forward study report missing or invalid."])

    performance = read_json(data / "performance.json")
    if performance:
        gaps = performance.get("sourceGaps") or []
        transition = performance.get("sourceTransition")
        benchmark = performance.get("benchmarkSource") or {}
        min_ranked = performance.get("minRanked")
        ranking_target = performance.get("rankingTarget", 500)
        ranking_partial = isinstance(min_ranked, int) and min_ranked < ranking_target
        performance_notes = []
        if gaps:
            performance_notes.append("Special-session source gaps are segmented; returns are not bridged across missing dates.")
        if transition:
            performance_notes.append(transition.get("reason") or "Legacy study provenance was retained during migration to GitHub-only EOD data.")
        if ranking_partial:
            performance_notes.append(f"Historical replay ranking coverage is {min_ranked}/{ranking_target}; only stocks with sufficient continuous price history are ranked.")
        if performance.get("retained"):
            performance_notes.append(performance.get("retainedReason") or "The last verified performance report was retained because current published data did not support a safe refresh.")
        bench_non_commercial = bool(benchmark.get("license") and "Non-Commercial" in str(benchmark.get("license", "")))
        if bench_non_commercial:
            performance_notes.append("Benchmark source is licensed for non-commercial research/personal use; only aggregate results are published.")
        items["historical_performance"] = dataset(
            "partial" if gaps or transition or ranking_partial or performance.get("retained") or bench_non_commercial else "healthy",
            latest=performance.get("end"), inputs=performance.get("inputs"),
            source_type=performance.get("sourceType"), source_transition=transition,
            retained=bool(performance.get("retained")), retained_reason=performance.get("retainedReason"),
            min_ranked=min_ranked, ranking_target=ranking_target, ranking_coverage_pct=performance.get("rankingCoveragePct"),
            benchmark_repository=benchmark.get("repository"),
            benchmark_commit=benchmark.get("commit"),
            benchmark_license=benchmark.get("license"),
            raw_benchmark_series_published=benchmark.get("rawSeriesPublished", False),
            source_gaps=gaps, notes=performance_notes)
    else:
        items["historical_performance"] = dataset("unavailable", notes=["Historical performance report missing or invalid."])

    if groups:
        hist = groups.get("historicalUniverse") or {}
        cov = groups.get("coverage") or {}
        archive_sessions = hist.get("archivedSessionCount", 0)
        matrix = groups.get("matrix") or {}
        items["groups_rrg_matrix"] = dataset("healthy" if radar_latest and groups.get("latest") == radar_latest else "partial",
            latest=groups.get("latest"), groups=len(groups.get("groups") or []),
            sectors=len(groups.get("sectors") or []), rrg_groups=len(groups.get("rrgGroups") or []),
            matrix_symbols=matrix.get("stockCount", 0), mapped_symbols=matrix.get("mappedCount", 0),
            archived_universe_sessions=archive_sessions,
            archived_universe_coverage_pct=cov.get("archivedUniverseCoveragePct"),
            notes=[])
        items["point_in_time_universe"] = dataset("healthy" if archive_sessions >= 252 else "partial",
            sessions=archive_sessions, first_date=hist.get("archiveFirstDate"),
            latest_date=hist.get("archiveLatestDate"),
            coverage_pct=cov.get("archivedUniverseCoveragePct"),
            notes=[] if archive_sessions >= 252 else ["Point-in-time membership archive is not yet a full year; older replay can be survivorship-biased."])
    else:
        items["groups_rrg_matrix"] = dataset("unavailable", notes=["eod/groups.json missing or invalid."])
        items["point_in_time_universe"] = dataset("unavailable", notes=["Universe archive metadata missing."])

    if breadth:
        items["breadth"] = dataset("healthy" if radar_latest and breadth.get("latest") == radar_latest else "partial",
            latest=breadth.get("latest"), sessions=len(breadth.get("history") or []),
            universe=(breadth.get("coverage") or {}).get("universeCount"),
            notes=[])
    else:
        items["breadth"] = dataset("unavailable", notes=["eod/breadth.json missing or invalid."])

    if scan:
        scan_cov = scan.get("coverage") or {}
        scan_symbols = scan_cov.get("symbolsEvaluated", 0)
        fundamental_coverage = scan_cov.get("fundamentalCoverage", 0)
        listing_coverage = scan_cov.get("listingDateCoverage", 0)
        annual_eps_coverage = scan_cov.get("annualEpsGrowthCoverage", 0)
        ttm_eps_coverage = scan_cov.get("ttmEpsGrowthCoverage", 0)
        institutional_coverage = scan_cov.get("institutionalSponsorshipCoverage", 0)
        scan_notes = []
        if fundamental_coverage < scan_symbols:
            scan_notes.append(f"Quarterly XBRL is joined for {fundamental_coverage}/{scan_symbols} evaluated symbols; TTM EPS and FII+DII ownership-change proxies require eight quarters / two filed ownership quarters respectively.")
        if annual_eps_coverage < scan_symbols:
            scan_notes.append(f"Annual-report EPS growth is available for {annual_eps_coverage}/{scan_symbols} evaluated symbols; provider-flagged years and incomplete adjacent fiscal-year pairs are excluded.")
        if ttm_eps_coverage < scan_symbols:
            scan_notes.append(f"Four-quarter TTM EPS growth is available for {ttm_eps_coverage}/{scan_symbols} evaluated symbols; eight valid filed quarters are required.")
        if institutional_coverage < scan_symbols:
            scan_notes.append(f"FII+DII ownership-change proxy is available for {institutional_coverage}/{scan_symbols} evaluated symbols; two consecutive filed ownership quarters are required.")
        if listing_coverage < scan_symbols:
            scan_notes.append(f"Verified listing dates are joined for {listing_coverage}/{scan_symbols} evaluated symbols; IPO-age screens remain unavailable.")
        if not radar_latest or scan.get("latest") != radar_latest:
            scan_notes.append("Scanner and EOD radar dates do not match.")
        scanner_status = "healthy" if not scan_notes else "partial"
        items["scanner"] = dataset(scanner_status,
            latest=scan.get("latest"), symbols=scan_symbols,
            rows=len(scan.get("rows") or []), screeners=len(scan.get("screeners") or {}),
            quarterly_fundamental_coverage=fundamental_coverage,
            quarterly_yoy_coverage=scan_cov.get("fundamentalYoYCoverage", 0),
            annual_eps_growth_coverage=annual_eps_coverage,
            ttm_eps_growth_coverage=ttm_eps_coverage,
            institutional_ownership_change_coverage=institutional_coverage,
            listing_date_coverage=listing_coverage,
            notes=scan_notes)
    else:
        items["scanner"] = dataset("unavailable", notes=["eod/scan.json missing or invalid."])

    if health:
        items["market_health"] = dataset("healthy" if radar_latest and health.get("latest") == radar_latest else "partial",
            latest=health.get("latest"), score=health.get("healthScore"),
            posture=health.get("exposurePosture"), available_weight=(health.get("coverage") or {}).get("availableWeight"),
            notes=[])
    else:
        items["market_health"] = dataset("unavailable", notes=["eod/market-health.json missing or invalid."])

    picks = read_json(data / "daily_picks.json")
    swinglab = read_json(eod / "swinglab.json")
    radar_eq_list = (radar or {}).get("equitySymbols") if isinstance((radar or {}).get("equitySymbols"), list) else None
    reconciliation = [
        {
            "dataset": "picker_eq",
            "label": "Daily Picker (EQ Bhavcopy)",
            "count": (picks or {}).get("eq_symbols_latest"),
            "session": (picks or {}).get("session_date") or ((picks or {}).get("data_health") or {}).get("latest_session"),
            "membership_rule": "All active NSE EQ series rows in daily cash bhavcopy (includes <50D & lower-liquidity names).",
            "price_basis": "Adjusted for documented splits/bonuses via reset markers",
        },
        {
            "dataset": "browser_radar",
            "label": "Browser Radar Tape",
            "count": (radar or {}).get("count"),
            "equity_count": len(radar_eq_list) if radar_eq_list is not None else None,
            "session": (radar or {}).get("latest"),
            "membership_rule": "Symbols meeting EOD chart bridge history requirements; unresolved corporate-action rows marked excluded.",
            "price_basis": "Declared adjusted OHLCV (with separate raw volume archive)",
        },
        {
            "dataset": "breadth",
            "label": "Breadth Universe",
            "count": ((breadth or {}).get("coverage") or {}).get("universeCount"),
            "session": (breadth or {}).get("latest"),
            "membership_rule": "Common-equity universe passing StockBee-style raw price & liquidity filters per session.",
            "price_basis": "Adjusted price direction + raw liquidity filters",
        },
        {
            "dataset": "groups_matrix",
            "label": "Groups / RRG Matrix",
            "count": ((groups or {}).get("matrix") or {}).get("stockCount"),
            "session": (groups or {}).get("latest"),
            "membership_rule": "Active common-equity symbols with industry/sector taxonomy resolution and RS history.",
            "price_basis": "Adjusted OHLCV",
        },
        {
            "dataset": "scanner",
            "label": "Scanner (scan.json)",
            "count": ((scan or {}).get("coverage") or {}).get("symbolsEvaluated"),
            "session": (scan or {}).get("latest"),
            "membership_rule": "Eligible common equities with exact date-aligned adjusted + raw OHLCV (>=50 sessions).",
            "price_basis": "Adjusted prices + raw NSE volume",
        },
        {
            "dataset": "liquid_research",
            "label": "Swing Lab Liquid Universe",
            "count": (swinglab or {}).get("symbolsScanned"),
            "session": (swinglab or {}).get("lastDate"),
            "membership_rule": "Top liquid common equities ranked by 20D median turnover with >=220 sessions.",
            "price_basis": "Adjusted OHLCV",
        },
    ]

    impact_remedy = {
        "eod_radar": ("Breakout scans and chart closes reflect the latest validated session only.", "Retry Sync after NSE evening publish (~17:30–22:00 IST)."),
        "scanner": ("Missing XBRL, listing-date, or ownership fields stay blank instead of zero-filled.", "Technical A+ scans continue; fundamental screens narrow to filed coverage."),
        "fundamentals": ("Quarterly growth/SHP checks are unavailable for unfiled symbols.", "Wait for next NSE XBRL refresh cycle (4× daily)."),
        "deals": ("Missing BSE/NSE side leaves disclosed deal totals incomplete.", "Bulk/block signals label single-exchange scope until both feeds succeed."),
        "institutional_flows": ("FII/DII net cash totals may lag by 1 session.", "Prior verified date stays displayed; no zero-fill."),
        "corporate_actions": ("Unresolved splits/bonuses are quarantined from rankings.", "Inspect adjustment-status.json; do not force unadjusted symbols into scans."),
        "point_in_time_universe": ("Pre-archive replay dates can carry survivorship bias.", "Treat historical group replays prior to archive start as research only."),
        "historical_study": ("Strict survivorship-safe subset excludes unresolved identity/membership spans.", "Use labelled coverage % when interpreting historical hit rates."),
        "historical_performance": ("Benchmark or legacy history uses non-overlapping or partial coverage.", "Do not compare unaligned dates directly."),
    }
    for name, item in items.items():
        if item.get("status") != "healthy":
            imp, rem = impact_remedy.get(name, (f"{name} is {item.get('status')}; affected signals are marked partial or unavailable.", "Independent tools remain usable; auto-sync retries on schedule."))
            item.setdefault("impact", imp)
            item.setdefault("remedy", rem)

    statuses = [x.get("status") for x in items.values()]
    overall = "healthy" if statuses and all(x == "healthy" for x in statuses) else "attention"
    return {"schema": "t1-production-data-quality-v1", "checked_at_utc": now.astimezone(dt.timezone.utc).isoformat(),
            "overall_status": overall, "healthy": statuses.count("healthy"),
            "partial": statuses.count("partial"), "stale": statuses.count("stale"),
            "unavailable": statuses.count("unavailable"),
            "last_verified_close": radar_latest or ((picks or {}).get("session_date") or None),
            "next_retry_note": "EOD watcher checks every 20m (17:37–22:17 IST), 30m (22:47–01:17 IST), and hourly overnight.",
            "reconciliation": reconciliation,
            "datasets": items}


def _audit_live_and_intraday(site: Path, now: dt.datetime, items: dict, *, live_quotes_path: Path | None = None, intraday_path: Path | None = None) -> None:
    lq_file = live_quotes_path if live_quotes_path is not None else (site / "data" / "live-quotes.json")
    if lq_file and lq_file.is_file():
        lq = read_json(lq_file)
        if isinstance(lq, dict):
            obs = str(lq.get("lastObservationAt") or lq.get("fetchedAt") or "")
            age_hours = None
            try:
                obs_dt = dt.datetime.fromisoformat(obs.replace("Z", "+00:00"))
                age_hours = round((now - obs_dt.astimezone(now.tzinfo or dt.timezone.utc)).total_seconds() / 3600.0, 2)
            except ValueError:
                pass
            session = str(lq.get("sessionDate") or "")
            status = "healthy" if age_hours is not None and 0 <= age_hours <= 18 else "stale"
            if lq.get("outcome") in ("provider_failed", "error") or not session:
                status = "unavailable"
            items["live_quotes"] = {
                "status": status,
                "provider": lq.get("provider") or "yahoo-spark",
                "outcome": lq.get("outcome") or "unknown",
                "session": session or None,
                "last_observation_at": obs or None,
                "age_hours": age_hours,
                "quote_count": len(lq.get("quotes") or {}),
                "notes": ["Delayed overlay only (never real-time or an EOD fill substitute)."],
            }
    id_file = intraday_path if intraday_path is not None else (site / "data" / "intraday.json")
    if id_file and id_file.is_file():
        intra = read_json(id_file)
        if isinstance(intra, dict):
            iday = str(intra.get("date") or "")
            rows_n = len(intra.get("rows") or {})
            levels_n = len(intra.get("levels") or {})
            status = "healthy" if iday and rows_n > 0 else "unavailable"
            radar_sess = (items.get("eod_radar") or {}).get("latest")
            if status == "healthy" and radar_sess and iday < radar_sess:
                status = "stale"
            items["intraday_scans"] = {
                "status": status,
                "session": iday or None,
                "previous": intra.get("previous") or None,
                "rows": rows_n,
                "levels": levels_n,
                "universe": intra.get("universe"),
                "fetched_at": intra.get("fetchedAt") or None,
                "notes": ["Delayed F&O cash-equity pivot scan; lags latest EOD session when stale." if status == "stale" else "Delayed F&O cash-equity pivot scan."],
            }


def main(argv: list[str]) -> int:
    args = list(argv[1:])
    live_path: Path | None = None
    intraday_path: Path | None = None
    site_arg = "_site"
    i = 0
    while i < len(args):
        if args[i] == "--live-quotes" and i + 1 < len(args):
            live_path = Path(args[i + 1]); i += 2; continue
        if args[i] == "--intraday" and i + 1 < len(args):
            intraday_path = Path(args[i + 1]); i += 2; continue
        site_arg = args[i]; i += 1
    site = Path(site_arg)
    payload = audit(site)
    _audit_live_and_intraday(site, dt.datetime.now(IST), payload["datasets"], live_quotes_path=live_path, intraday_path=intraday_path)
    statuses = [x.get("status") for x in payload["datasets"].values()]
    payload["overall_status"] = "healthy" if statuses and all(x == "healthy" for x in statuses) else "attention"
    payload["healthy"] = statuses.count("healthy")
    payload["partial"] = statuses.count("partial")
    payload["stale"] = statuses.count("stale")
    payload["unavailable"] = statuses.count("unavailable")
    target = site / "data" / "data-quality.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(payload, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    tmp.replace(target)
    print("T1 production data audit:", payload["overall_status"],
          f"healthy={payload['healthy']} partial={payload['partial']} stale={payload['stale']} unavailable={payload['unavailable']}")
    for name, item in payload["datasets"].items():
        print(f"  {name}: {item['status']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
