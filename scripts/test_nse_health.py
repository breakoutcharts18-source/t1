import datetime as dt
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("nse_health_local", Path(__file__).with_name("nse_health.py"))
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class LocalGitHubEodHealthTests(unittest.TestCase):
    def test_local_archive_produces_pinned_source_digests_without_network(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            bhav = root / "bhav"
            bhav.mkdir()
            today = dt.date(2026, 12, 24)
            dates = [(today - dt.timedelta(days=i)).isoformat() for i in range(405, -1, -1)]
            (bhav / "index.json").write_text(json.dumps({"dates": dates}), encoding="utf-8")
            for day in dates[-5:]:
                parsed = dt.date.fromisoformat(day)
                date1 = parsed.strftime("%d-%b-%Y").upper()
                lines = ["SYMBOL,SERIES,DATE1,OPEN_PRICE,HIGH_PRICE,LOW_PRICE,CLOSE_PRICE,TTL_TRD_QNTY"]
                for i in range(1000):
                    lines.append(f"S{i:04d},EQ,{date1},10,11,9,10.5,1000")
                (bhav / f"sec_bhavdata_full_{parsed:%d%m%Y}.csv").write_text("\\n".join(lines) + "\\n", encoding="utf-8")
            report = mod.build_report(root, "a" * 40, now=dt.datetime(2026, 12, 24, tzinfo=mod.IST))
            self.assertEqual(report["status"], "available")
            self.assertEqual(report["source_commit"], "a" * 40)
            self.assertEqual(len(report["eq_digests"]), 5)
            self.assertFalse(report["external_requests"])
            self.assertFalse(report["daily_feed"]["live_updates"])

    def test_missing_recent_published_file_fails_closed(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "bhav").mkdir()
            dates = [(dt.date(2026, 12, 24) - dt.timedelta(days=i)).isoformat() for i in range(405, -1, -1)]
            (root / "bhav" / "index.json").write_text(json.dumps({"dates": dates}), encoding="utf-8")
            with self.assertRaises(FileNotFoundError):
                mod.build_report(root, "b" * 40, now=dt.datetime(2026, 12, 24, tzinfo=mod.IST))


if __name__ == "__main__":
    unittest.main()
