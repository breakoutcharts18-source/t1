import unittest
from stock_screener_release_manifest import build_manifest


class ReleaseManifestTests(unittest.TestCase):
    def test_selects_latest_india_bundle_and_preserves_digest(self):
        release = {
            "tag_name": "daily-price-data",
            "html_url": "https://github.com/xang1234/stock-screener/releases/tag/daily-price-data",
            "updated_at": "2026-12-23T02:24:10Z",
            "assets": [
                {"name": "daily-price-in-20261218.json.gz", "size": 123,
                 "digest": "sha256:" + "a" * 64, "browser_download_url": "https://example.test/old",
                 "updated_at": "2026-12-18T00:00:00Z"},
                {"name": "daily-price-in-20261222.json.gz", "size": 456,
                 "digest": "sha256:" + "b" * 64, "browser_download_url": "https://example.test/new",
                 "updated_at": "2026-12-22T00:00:00Z"},
                {"name": "daily-price-us-20261223.json.gz", "size": 789,
                 "digest": "sha256:" + "c" * 64, "browser_download_url": "https://example.test/us",
                 "updated_at": "2026-12-23T00:00:00Z"},
            ],
        }
        payload = build_manifest(release, checked_at="2026-12-23T03:00:00Z")
        self.assertEqual(payload["schema"], "t1-stock-screener-upstream-v1")
        self.assertEqual(payload["india_daily_price"]["as_of_date"], "2026-12-22")
        self.assertEqual(payload["india_daily_price"]["sha256"], "b" * 64)
        self.assertFalse(payload["india_daily_price"]["imported_into_t1"])

    def test_rejects_wrong_release(self):
        with self.assertRaisesRegex(ValueError, "Unexpected"):
            build_manifest({"tag_name": "v2.0.1", "assets": []})

    def test_rejects_missing_or_bad_digest(self):
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            build_manifest({"tag_name": "daily-price-data", "assets": [
                {"name": "daily-price-in-20261222.json.gz", "size": 1,
                 "digest": "bad", "browser_download_url": "https://example.test/file"}
            ]})

    def test_rejects_no_india_bundle(self):
        with self.assertRaisesRegex(ValueError, "No India"):
            build_manifest({"tag_name": "daily-price-data", "assets": []})


if __name__ == "__main__":
    unittest.main()
