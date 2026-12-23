"""Offline validation tests for optional transcript AI enrichment (v1 + v2)."""
import unittest
import tempfile
from pathlib import Path
import json
import urllib.request
from ai_research import (
    validate_ai,
    transcript_excerpt,
    verify_figures_against_source,
    estimate_cost,
    find_pending,
    NoRedirect,
    write_json_atomic,
)


class Tests(unittest.TestCase):
    def test_ai_index_is_written_atomically(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "concall-index.json"
            write_json_atomic(target, {"schema": 1, "companies": {}})
            self.assertEqual(json.loads(target.read_text()), {"schema": 1, "companies": {}})
            self.assertFalse(Path(str(target) + ".tmp").exists())

    def test_transcript_pdf_redirects_are_disabled(self):
        handler = NoRedirect()
        req = urllib.request.Request("https://www.bseindia.com/test.pdf")
        self.assertIsNone(handler.redirect_request(req, None, 302, "Found", {}, "https://evil.example/test.pdf"))

    def sample_v1(self):
        return {
            "summary": "Management discussed demand, capacity utilisation and the planned commissioning of the new facility. It also described the principal execution risks and the near-term operating priorities.",
            "positives": [{"text": "Management reported improving demand visibility.", "page": 4, "speaker": "Chief Executive"}],
            "risks": [], "execution": [], "guidance": [],
            "qa": [{"text": "Analyst question: asked about margin pressure.", "page": 17, "speaker": "Analyst question"}],
            "watchlist": [],
        }

    def sample_v2(self):
        return {
            "summary": "Management reported revenue growth of 22% YoY with stable EBITDA margin of 18.5% and outlined Rs 450 cr capex for FY27 commissioning.",
            "guidance": [{"text": "Company guided for 15% revenue growth in FY27.", "page": 3, "speaker": "CFO"}],
            "growth_drivers": [{"text": "Export volumes expanded 28% on new client wins.", "page": 2, "speaker": "CEO"}],
            "margins": [{"text": "EBITDA margin stood at 18.5% compared to 17.2% last year.", "page": 3, "speaker": "CFO"}],
            "capex": [{"text": "Planned capex of Rs 450 cr for plant expansion.", "page": 5, "speaker": "CEO"}],
            "risks": [{"text": "Raw material volatility remains a near-term risk.", "page": 6, "speaker": "CFO"}],
            "qa": [{"text": "Analyst question: asked about margin trajectory. Management answered margins remain stable.", "page": 12, "speaker": "Analyst question"}],
            "tone": {"label": "constructive", "rationale": "Consistent order-book visibility.", "page": 3},
            "changes_from_last_quarter": [{"text": "Guidance raised versus prior quarter commentary.", "page": 4, "speaker": "CEO"}],
            "promises_vs_delivery": [],
        }

    def test_accepts_grounded_shape(self):
        out = validate_ai(self.sample_v1(), "test-model", "a" * 64, "2026-12-22T00:00:00Z")
        self.assertEqual(out["provider"], "OpenAI")
        self.assertTrue(out["ai_generated"])
        self.assertEqual(out["positives"][0]["page"], 4)

    def test_accepts_v2_with_figure_verification(self):
        pages = {
            2: "Export volumes expanded 28% driven by new clients.",
            3: "We guide 15% revenue growth in FY27. EBITDA margin was 18.5% vs 17.2%.",
            4: "Guidance raised vs prior quarter.",
            5: "Capex of Rs 450 cr approved.",
            6: "Raw material volatility risk.",
            12: "Analyst asked about margin trajectory.",
        }
        out = validate_ai(
            self.sample_v2(),
            "gpt-4.1-mini",
            "b" * 64,
            "2026-12-23T00:00:00Z",
            allowed_pages=set(pages.keys()),
            document="https://www.bseindia.com/xml-data/corpfiling/AttachHis/test.pdf",
            page_texts=pages,
            schema_version=2,
        )
        self.assertEqual(out["version"], 2)
        self.assertEqual(out["tone"]["label"], "constructive")
        self.assertTrue(out["guidance"][0]["figures_verified"])
        self.assertTrue(out["capex"][0]["figures_verified"])
        self.assertEqual(out["guidance"][0]["document"], "https://www.bseindia.com/xml-data/corpfiling/AttachHis/test.pdf")

    def test_flags_unverified_figures(self):
        items = [{"text": "Management expects 99% growth and Rs 12345 cr sales.", "page": 1, "speaker": "CEO"}]
        checked = verify_figures_against_source(items, {1: "Steady demand in Q2 FY27."})
        self.assertFalse(checked[0]["figures_verified"])
        self.assertIn("99", checked[0]["unverified_numbers"])
        self.assertIn("12345", checked[0]["unverified_numbers"])

    def test_estimate_cost_returns_positive_usd(self):
        est = estimate_cost(10, model="gpt-4.1-mini")
        self.assertTrue(est["pricing_known"])
        self.assertGreater(est["estimated_usd"], 0)
        self.assertEqual(est["calls"], 10)

    def test_skips_already_processed_v2_transcripts(self):
        data = {
            "schema": 1,
            "companies": {
                "TCS": [
                    {"date": "2026-11-01", "period": "Q2 FY27", "report": {"pdf": "https://www.bseindia.com/a.pdf", "sha": "x" * 64, "ai": {"version": 2, "source_sha256": "x" * 64}}},
                    {"date": "2026-11-02", "period": "Q2 FY27", "report": {"pdf": "https://www.bseindia.com/b.pdf", "sha": "y" * 64}},
                ]
            },
        }
        pending = find_pending(data)
        self.assertEqual(len(pending), 1)
        self.assertEqual(pending[0][2]["report"]["sha"], "y" * 64)

    def test_rejects_missing_summary(self):
        x = self.sample_v1()
        x["summary"] = "short"
        with self.assertRaises(ValueError):
            validate_ai(x, "test-model", "a" * 64)

    def test_rejects_invalid_page(self):
        x = self.sample_v1()
        x["risks"] = [{"text": "This is a sufficiently long risk statement.", "page": 91, "speaker": "CEO"}]
        with self.assertRaises(ValueError):
            validate_ai(x, "test-model", "a" * 64)

    def test_rejects_unstructured_claim(self):
        x = self.sample_v1()
        x["guidance"] = ["Revenue will double"]
        with self.assertRaises(ValueError):
            validate_ai(x, "test-model", "a" * 64)

    def test_rejects_page_not_in_supplied_excerpt(self):
        x = self.sample_v1()
        with self.assertRaises(ValueError):
            validate_ai(x, "test-model", "a" * 64, allowed_pages={1, 2, 3})

    def test_excerpt_keeps_page_labels(self):
        x = transcript_excerpt("Page one\fPage two\fPage three", limit=200)
        self.assertIn("[PDF PAGE 1]", x)
        self.assertIn("[PDF PAGE 3]", x)


if __name__ == "__main__":
    unittest.main()
