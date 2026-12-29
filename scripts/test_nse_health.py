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
                (bhav / f"sec_bhavdata_full_{parsed:%d%m%Y}.csv").write_text("\n".join(lines) + "\n", encoding="utf-8")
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


class PublishedCloseTests(unittest.TestCase):
    def setUp(self):
        from bhavcopy_fallback import supplement, COLUMNS
        self.supplement = supplement
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.bhav = self.root / "bhav"
        self.bhav.mkdir()
        self.index = self.bhav / "index.json"
        self.index.write_text(json.dumps({"dates": ["2026-12-24"], "holidays": ["2026-12-25"]}))
        self.after = dt.datetime(2026, 12, 28, 16, 0, tzinfo=mod.IST)
        self.prior = self.bhav / "sec_bhavdata_full_24122026.csv"
        self.new = self.bhav / "sec_bhavdata_full_28122026.csv"
        self.data = (",".join(COLUMNS) + "\n" + "".join(
            f"T{i:04}, EQ, 28-Dec-2026, 10, 10, 11, 9, 10, 10, 10, 100, 0.01, 10, 80, 80\n"
            for i in range(1200))).encode()
        self.prior.write_bytes(self.data.replace(b"28-Dec", b"24-Dec"))

    def test_cross_checked_prior_session_over_holiday(self):
        calls = []
        def fetch(repo, path):
            self.assertTrue(path.endswith("/" + self.new.name))
            calls.append(repo)
            return str(len(calls)) * 40, self.data
        proof = self.supplement(self.root, self.after, fetch)
        self.assertEqual(len(set(calls)), 2)
        self.assertEqual(proof["matched_previous_closes"], 1200)
        self.assertEqual(mod.validate_bhavcopy(self.new, "2026-12-28"), (1200, proof["sha256"]))
        self.assertEqual(self.new.read_bytes(), self.data)
        self.assertEqual(json.loads(self.index.read_text())["dates"], ["2026-12-24", "2026-12-28"])
        self.assertIsNone(self.supplement(self.root, self.after, fetch))
        self.assertEqual(len(calls), 2)

    def test_no_early_close_or_skipped_session(self):
        for now in (self.after - dt.timedelta(seconds=1), self.after + dt.timedelta(days=1)):
            self.assertIsNone(self.supplement(self.root, now, lambda *_: self.fail("unexpected download")))

    def test_invalid_pair_never_changes_the_archive(self):
        old_index, old_prices = self.index.read_bytes(), self.prior.read_bytes()
        for damaged in (self.data.replace(b"28-Dec", b"25-Dec"),
                        self.data.replace(b"28-Dec-2026, 10,", b"28-Dec-2026, 12,"),
                        self.data.replace(b"11, 9,", b"8, 9,"),
                        self.data.replace(b"T0001", b"T0000"),
                        b"\n".join(self.data.splitlines()[:1030])):
            with self.assertRaises(ValueError):
                self.supplement(self.root, self.after, lambda *_, damaged=damaged: ("a" * 40, damaged))
        copies = iter([self.data, self.data + b"\n", self.data + b"\r\n"])
        with self.assertRaisesRegex(ValueError, "disagree"):
            self.supplement(self.root, self.after, lambda *_: ("b" * 40, next(copies)))
        self.assertEqual(self.index.read_bytes(), old_index)
        self.assertEqual(self.prior.read_bytes(), old_prices)
        self.assertFalse(self.new.exists())

    def test_falls_back_to_third_automated_mirror_when_manual_missing(self):
        seen = []
        def fetch(repo, path):
            seen.append((repo, path))
            if repo == "Manraj2023/nse-stock-analyzer-data":
                raise OSError("HTTP 404")
            return ("c" if "gangavijay" in repo else "d") * 40, self.data
        proof = self.supplement(self.root, self.after, fetch)
        self.assertEqual([r for r, _ in seen], [
            "gangavijay/nse-bhavcopy",
            "Manraj2023/nse-stock-analyzer-data",
            "pratikm24/nse-delivery-mirror",
        ])
        self.assertEqual(seen[2][1], "delivery/2026-12-28.csv")
        self.assertEqual(len(proof["sources"]), 2)
        self.assertEqual({s["repository"] for s in proof["sources"]}, {
            "gangavijay/nse-bhavcopy",
            "pratikm24/nse-delivery-mirror",
        })

    def test_falls_back_to_verified_official_nse_csv_when_mirrors_lag(self):
        def missing(*_):
            raise OSError("HTTP 404")
        url = "https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_28122026.csv"
        with self.assertRaises(ValueError):
            self.supplement(self.root, self.after, missing, official_fetch=lambda _n: ("https://evil.example/x.csv", self.data))
        self.assertFalse(self.new.exists())
        proof = self.supplement(self.root, self.after, missing, official_fetch=lambda _n: (url, self.data))
        self.assertTrue(proof["official_refresh"])
        self.assertEqual(proof["official_url"], url)
        self.assertEqual(proof["eq_symbols"], 1200)
        self.assertEqual(proof["matched_previous_closes"], 1200)
        self.assertTrue(self.new.exists())

    def test_bridges_multi_session_gap_sequentially_when_enabled(self):
        day29 = self.data.replace(b"28-Dec", b"29-Dec")
        day30 = self.data.replace(b"28-Dec", b"30-Dec")
        by_name = {
            "sec_bhavdata_full_28122026.csv": self.data,
            "sec_bhavdata_full_29122026.csv": day29,
            "sec_bhavdata_full_30122026.csv": day30,
        }
        after30 = dt.datetime(2026, 12, 30, 16, 0, tzinfo=mod.IST)
        # Default max_gap_sessions=1 still refuses multi-session gap.
        self.assertIsNone(self.supplement(self.root, after30, lambda *_: self.fail("unexpected")))
        # With max_gap_sessions=4, all 3 consecutive sessions chain-verify and land cleanly.
        proof = self.supplement(
            self.root, after30,
            lambda _r, _p: (_ for _ in ()).throw(OSError("HTTP 404")),
            official_fetch=lambda n: (f"https://nsearchives.nseindia.com/products/content/{n}", by_name[n]),
            max_gap_sessions=4,
        )
        self.assertEqual(proof["session"], "2026-12-30")
        self.assertEqual(proof["previous"], "2026-12-29")
        self.assertTrue(proof["official_refresh"])
        self.assertEqual(
            json.loads(self.index.read_text())["dates"],
            ["2026-12-24", "2026-12-28", "2026-12-29", "2026-12-30"],
        )


if __name__ == "__main__":
    unittest.main()
