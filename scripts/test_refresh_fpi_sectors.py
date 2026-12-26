#!/usr/bin/env python3
"""Unit tests for scripts/refresh_fpi_sectors.py."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import refresh_fpi_sectors as rfs  # noqa: E402


def _make_nsdl_html(
    prev_auc_date: str = "September 30, 2026",
    prev_net_range: str = "September 16-30, 2026",
    curr_net_range: str = "October 01-15, 2026",
    curr_auc_date: str = "October 15, 2026",
    sectors: list[tuple[str, str, str, str]] | None = None,
    grand_auc: str = "65,94,378",
) -> str:
    """Build a realistic 98-column, 4-header-row NSDL fortnightly sector HTML report."""
    if sectors is None:
        base = [
            ("Automobile and Auto Components", "-3,542", "-6,533", "4,77,593"),
            ("Capital Goods", "-1,353", "-3,886", "4,76,822"),
            ("Chemicals", "-133", "41", "1,19,343"),
            ("Construction", "381", "-1,224", "1,12,879"),
            ("Construction Materials", "-847", "-564", "94,263"),
            ("Consumer Durables", "-1,508", "-586", "1,79,333"),
            ("Consumer Services", "1,911", "-1,931", "2,87,273"),
            ("Diversified", "115", "43", "3,626"),
            ("Fast Moving Consumer Goods", "-972", "-8,172", "2,68,394"),
            ("Financial Services", "-6,943", "-8,634", "20,35,663"),
            ("Forest Materials", "6", "-50", "1,176"),
            ("Healthcare", "3", "-5,497", "5,04,679"),
            ("Information Technology", "-38", "2,599", "3,98,397"),
            ("Media, Entertainment & Publication", "31", "252", "11,084"),
            ("Metals & Mining", "-2,322", "-3,693", "2,63,323"),
            ("Oil, Gas & Consumable Fuels", "-4,469", "-3,680", "4,29,974"),
            ("Power", "-570", "-1,732", "2,35,832"),
            ("Realty", "19", "(578)", "1,11,753"),
            ("Services", "1,397", "262", "1,86,896"),
            ("Telecommunication", "-2,423", "-3,928", "3,43,057"),
            ("Textiles", "636", "-59", "21,265"),
            ("Utilities", "-33", "-34", "2,725"),
            ("Sovereign", "0", "0", "0"),
            ("Others", "-1,091", "-372", "29,028"),
        ]
        sectors = base

    leaves = [
        "Equity", "Debt General Limit", "Debt VRR", "Debt-FAR", "Hybrid",
        "Equity", "Debt General Limit", "Hybrid", "Solution oriented", "Other", "AIF", "Total",
    ]
    r1 = (
        f'<th rowspan="4">Sr. No.</th><th rowspan="4">Sectors</th>'
        f'<th colspan="24">AUC as on {prev_auc_date}</th>'
        f'<th colspan="24">Net Investment {prev_net_range}</th>'
        f'<th colspan="24">Net Investment {curr_net_range}</th>'
        f'<th colspan="24">AUC as on {curr_auc_date}</th>'
    )
    r2 = "".join('<th colspan="12">IN INR Cr.</th><th colspan="12">IN USD Mn</th>' for _ in range(4))
    r3 = "".join(
        '<th>Equity</th><th colspan="3">Debt</th><th>Hybrid</th><th colspan="5">Mutual Funds</th><th>AIF</th><th>Total</th>'
        for _ in range(8)
    )
    r4 = "".join("<th>" + x + "</th>" for x in (leaves * 8))

    body_rows = []
    for i, (name, p_net, c_net, auc) in enumerate(sectors, 1):
        zeros_11 = "<td>0</td>" * 11
        usd_12 = "<td>0</td>" * 12
        body_rows.append(
            f"<tr><td>{i}</td><td>{name}</td>"
            f"<td>0</td>{zeros_11}{usd_12}"
            f"<td>{p_net}</td>{zeros_11}{usd_12}"
            f"<td>{c_net}</td>{zeros_11}{usd_12}"
            f"<td>{auc}</td>{zeros_11}{usd_12}</tr>"
        )
    zeros_11 = "<td>0</td>" * 11
    usd_12 = "<td>0</td>" * 12
    body_rows.append(
        f"<tr><td></td><td>Grand Total</td>"
        f"<td>0</td>{zeros_11}{usd_12}"
        f"<td>-21,745</td>{zeros_11}{usd_12}"
        f"<td>-47,955</td>{zeros_11}{usd_12}"
        f"<td>{grand_auc}</td>{zeros_11}{usd_12}</tr>"
    )
    # Wrap inside an outer layout table to ensure nested table handling works.
    return (
        f"<html><body><table><tr><td>nav</td></tr><tr><td>"
        f"<table><tr>{r1}</tr><tr>{r2}</tr><tr>{r3}</tr><tr>{r4}</tr>"
        + "".join(body_rows)
        + "</table></td></tr></table></body></html>"
    )


class TestRefreshFpiSectors(unittest.TestCase):
    def test_selection_parsing_prefixes_web_and_prefers_filename_date(self) -> None:
        html = """
        <select id="ddlfortnighly">
          <option value="~/StaticReports/Fortnightly_Sector_wise_FII_Investment_Data/FIIInvestSector_Dec152026.html">DEC 15, 2026</option>
          <option value="/web/StaticReports/Fortnightly_Sector_wise_FII_Investment_Data/FIIInvestSector_Nov302026.html">NOV 30, 2026</option>
          <option value="~/StaticReports/Fortnightly_Sector_wise_FII_Investment_Data/FIIInvestSector_Feb282023.html">Feb 28, 2022</option>
          <option value="https://evil.example/FIIInvestSector_Jan152026.html">JAN 15, 2026</option>
        </select>
        """
        periods = rfs.parse_selection_periods(html)
        self.assertEqual([p["date"] for p in periods], ["2026-12-15", "2026-11-30", "2023-02-28"])
        self.assertTrue(periods[0]["url"].startswith("https://www.fpi.nsdl.co.in/web/StaticReports/"))

    def test_parse_sector_report_extracts_both_fortnights_and_share_pct(self) -> None:
        parsed = rfs.parse_sector_report(_make_nsdl_html(), report_date="2026-10-15")
        cur = parsed["current"]
        prev = parsed["previous"]
        self.assertEqual(cur["date"], "2026-10-15")
        self.assertEqual(prev["date"], "2026-09-30")
        self.assertEqual(cur["auc_equity_cr"], 6594378.0)
        self.assertEqual(cur["grand_total_net_cr"], -47955.0)
        self.assertEqual(prev["grand_total_net_cr"], -21745.0)
        self.assertEqual(cur["sectors"]["Financial Services"]["net_cr"], -8634.0)
        self.assertAlmostEqual(cur["sectors"]["Financial Services"]["share_pct"], 30.87, places=2)
        self.assertEqual(cur["sectors"]["Information Technology"]["net_cr"], 2599.0)
        self.assertEqual(cur["sectors"]["Realty"]["net_cr"], -578.0)
        self.assertEqual(cur["sectors"]["Sovereign"]["share_pct"], 0.0)
        self.assertEqual(prev["sectors"]["Financial Services"]["net_cr"], -6943.0)
        self.assertFalse(prev["has_auc"])

    def test_rollups_aggregate_1_6_24_periods_and_flag_partial(self) -> None:
        periods = []
        for idx in range(8):
            month = 12 - (idx // 2)
            day = 15 if idx % 2 == 0 else 28
            if idx == 0:
                d = "2026-12-15"
            else:
                d = f"2026-{month:02d}-{day:02d}"
            periods.append({
                "date": d,
                "label": d,
                "auc_as_on": d,
                "auc_equity_cr": 1000.0,
                "has_auc": idx == 0,
                "sectors": {
                    "Financial Services": {"net_cr": 100.0, "auc_cr": 300.0 if idx == 0 else None},
                    "Power": {"net_cr": -50.0, "auc_cr": 50.0 if idx == 0 else None},
                },
            })
        rollups = rfs.compute_rollups(periods)
        self.assertEqual(rollups["fortnight"]["periods"], 1)
        self.assertFalse(rollups["fortnight"]["partial"])
        self.assertEqual(rollups["fortnight"]["rows"][0]["sector"], "Financial Services")
        self.assertEqual(rollups["fortnight"]["rows"][0]["net_cr"], 100.0)
        self.assertEqual(rollups["fortnight"]["rows"][0]["share_pct"], 30.0)
        self.assertEqual(rollups["3m"]["periods"], 6)
        self.assertFalse(rollups["3m"]["partial"])
        self.assertEqual(rollups["3m"]["rows"][0]["net_cr"], 600.0)
        self.assertEqual(rollups["3m"]["rows"][1]["net_cr"], -300.0)
        self.assertTrue(rollups["1y"]["partial"])
        self.assertEqual(rollups["1y"]["periods"], 8)
        self.assertEqual(rollups["1y"]["rows"][0]["net_cr"], 800.0)

    def test_safe_url_blocks_non_nsdl(self) -> None:
        self.assertFalse(rfs._safe_nsdl_url("https://example.com/web/StaticReports/Fortnightly_Sector_wise_FII_Investment_Data/x.html"))
        self.assertFalse(rfs._safe_nsdl_url("http://www.fpi.nsdl.co.in/web/Reports/FPI_Fortnightly_Selection.aspx", allow_selection=True))
        self.assertTrue(rfs._safe_nsdl_url(rfs.SELECTION_URL, allow_selection=True))


if __name__ == "__main__":
    unittest.main()
