import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import extract_baseline as mod


class ExtractBaselineTests(unittest.TestCase):
    def test_extracts_mcfull_and_mcapital(self):
        html = (
            "<script>const mcDate='2026-12-23';"
            'const mcFull={"m":{"TCS":[1,2]},"q":{},"h":{},"p":{},"s":{},"i":[]};'
            "</script>"
            '<script type="application/json" id="mcapitalData">{"TCS":[{"title":"Result"}]}</script>'
        )
        mc, cap = mod.extract(html)
        self.assertEqual(mc["schema"], "t1-mcfull-baseline-v1")
        self.assertEqual(mc["mcDate"], "2026-12-23")
        self.assertEqual(mc["mcFull"]["m"]["TCS"], [1, 2])
        self.assertEqual(cap["schema"], "t1-mcapital-baseline-v1")
        self.assertEqual(cap["announcements"]["TCS"][0]["title"], "Result")

    def test_writes_atomic_files(self):
        html = (
            "<script>const mcDate='2026-12-23';"
            'const mcFull={"m":{},"q":{},"h":{},"p":{},"s":{},"i":[]};'
            "</script>"
        )
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "v1.html"
            out = Path(tmp) / "data"
            src.write_text(html, encoding="utf-8")
            rc = mod.main(["extract_baseline.py", str(src), str(out)])
            self.assertEqual(rc, 0)
            self.assertEqual(json.loads((out / "mcfull-baseline.json").read_text())["mcDate"], "2026-12-23")
            self.assertEqual(json.loads((out / "mcapital-baseline.json").read_text())["announcements"], {})

    def test_fails_when_mcfull_missing(self):
        with self.assertRaises(ValueError):
            mod.extract("<html><body>no baseline</body></html>")


if __name__ == "__main__":
    unittest.main()
