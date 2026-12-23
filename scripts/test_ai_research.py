"""Offline validation tests for optional transcript AI enrichment."""
import unittest
from ai_research import validate_ai, transcript_excerpt, estimate_cost

class Tests(unittest.TestCase):
    def sample(self):
        return {
            "summary": "Management discussed demand, capacity utilisation and the planned commissioning of the new facility. It also described the principal execution risks and the near-term operating priorities.",
            "positives": [{"text": "Management reported improving demand visibility.", "page": 4, "speaker": "Chief Executive"}],
            "risks": [], "execution": [], "guidance": [],
            "qa": [{"text": "Analyst question: asked about margin pressure.", "page": 17, "speaker": "Analyst question"}],
            "watchlist": [], "margins": [], "capex": [], "tone": [], "quarter_changes": []
        }

    def test_accepts_grounded_shape(self):
        out = validate_ai(self.sample(), "test-model", "a" * 64, "2026-12-22T00:00:00Z")
        self.assertEqual(out["provider"], "OpenAI")
        self.assertEqual(out["positives"][0]["page"], 4)
        self.assertEqual(out["margins"], [])
        self.assertEqual(out["capex"], [])
        self.assertEqual(out["tone"], [])
        self.assertEqual(out["quarter_changes"], [])

    def test_rejects_missing_summary(self):
        x = self.sample()
        x["summary"] = "short"
        with self.assertRaises(ValueError):
            validate_ai(x, "test-model", "a" * 64)

    def test_rejects_invalid_page(self):
        x = self.sample()
        x["risks"] = [{"text": "This is a sufficiently long risk statement.", "page": 91, "speaker": "CEO"}]
        with self.assertRaises(ValueError):
            validate_ai(x, "test-model", "a" * 64)

    def test_rejects_unstructured_claim(self):
        x = self.sample()
        x["guidance"] = ["Revenue will double"]
        with self.assertRaises(ValueError):
            validate_ai(x, "test-model", "a" * 64)

    def test_rejects_page_not_in_supplied_excerpt(self):
        x = self.sample()
        with self.assertRaises(ValueError):
            validate_ai(x, "test-model", "a" * 64, allowed_pages={1, 2, 3})

    def test_cost_preflight_uses_conservative_output_cap(self):
        estimate = estimate_cost(["x" * 4000, "y" * 2000], "gpt-5.4-mini")
        self.assertEqual(estimate["calls"], 2)
        self.assertEqual(estimate["estimated_input_tokens"], 2400)
        self.assertEqual(estimate["output_token_budget"], 4400)
        self.assertEqual(estimate["input_usd_per_million"], 0.75)
        self.assertEqual(estimate["output_usd_per_million"], 4.5)
        self.assertGreater(estimate["estimated_max_usd"], 0)

    def test_unknown_model_requires_explicit_pricing(self):
        self.assertIsNone(estimate_cost(["transcript"], "custom-model"))
        estimate = estimate_cost(["transcript"], "custom-model", "1.0", "5.0")
        self.assertIsNotNone(estimate)
        self.assertEqual(estimate["input_usd_per_million"], 1.0)

    def test_excerpt_keeps_page_labels(self):
        x = transcript_excerpt("Page one\fPage two\fPage three", limit=200)
        self.assertIn("[PDF PAGE 1]", x)
        self.assertIn("[PDF PAGE 3]", x)

if __name__ == "__main__":
    unittest.main()
