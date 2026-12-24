import csv
import tempfile
import unittest
from pathlib import Path

from import_pit_index_universe import import_csv


COMMIT = "2cb41455d07418748f9bfce2039ca6d241fab011"


def write_csv(path: Path, rows: list[dict]) -> None:
    fields = ["as_of_date", "pit_available_date", "year_month", "index_name", "isin",
              "company_name", "industry", "rank", "benchmark_weight_pct"]
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


def row(month: str, isin: str, rank: int) -> dict:
    year, mon = map(int, month.split("-"))
    from calendar import monthrange
    last_day = monthrange(year, mon)[1]
    as_of = f"{year:04d}-{mon:02d}-{last_day:02d}"
    next_month = 1 if mon == 12 else mon + 1
    next_year = year + 1 if mon == 12 else year
    return {
        "as_of_date": as_of, "pit_available_date": f"{next_year:04d}-{next_month:02d}-10",
        "year_month": month, "index_name": "NIFTY_500", "isin": isin,
        "company_name": f"Company {rank}", "industry": "Industrials",
        "rank": rank, "benchmark_weight_pct": "0.2",
    }


class PitIndexUniverseTests(unittest.TestCase):
    def test_imports_monthly_isin_membership_and_availability(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "pit.csv"
            rows = [row("2025-01", f"INE{n:09d}", n) for n in range(1, 501)]
            rows += [row("2025-02", f"INE{n:09d}", n) for n in range(1, 501)]
            write_csv(path, rows)
            result = import_csv(path, commit=COMMIT, expected_months=2)
            self.assertEqual(result["coverage"]["months"], 2)
            self.assertEqual(result["coverage"]["rows"], 1000)
            self.assertEqual(result["snapshots"][0]["availableDate"], "2025-02-10")
            self.assertEqual(result["snapshots"][0]["members"][0]["rank"], 1)
            self.assertEqual(result["methodology"]["identityKey"], "ISIN")
            self.assertIn("not the all-NSE", result["methodology"]["scopeWarning"])

    def test_rejects_duplicate_isin(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "pit.csv"
            rows = [row("2025-01", f"INE{n:09d}", n) for n in range(1, 501)]
            rows[-1]["isin"] = rows[0]["isin"]
            write_csv(path, rows)
            with self.assertRaisesRegex(ValueError, "Duplicate ISIN"):
                import_csv(path, commit=COMMIT)

    def test_allows_tied_ranks_from_equal_source_weights(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "pit.csv"
            rows = [row("2025-01", f"INE{n:09d}", n) for n in range(1, 501)]
            rows[1]["rank"] = rows[0]["rank"]
            write_csv(path, rows)
            result = import_csv(path, commit=COMMIT)
            self.assertEqual(result["snapshots"][0]["members"][0]["rank"], 1)
            self.assertEqual(result["snapshots"][0]["members"][1]["rank"], 1)

    def test_rejects_lookahead_and_future_data_leak(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "pit.csv"
            rows = [row("2025-01", f"INE{n:09d}", n) for n in range(1, 501)]
            rows[0]["pit_available_date"] = "2025-01-30"
            write_csv(path, rows)
            with self.assertRaisesRegex(ValueError, "Look-ahead violation"):
                import_csv(path, commit=COMMIT)

    def test_rejects_missing_month_and_bad_constituent_count(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "pit.csv"
            rows = [row("2025-01", f"INE{n:09d}", n) for n in range(1, 501)]
            rows += [row("2025-03", f"INE{n:09d}", n) for n in range(1, 501)]
            write_csv(path, rows)
            with self.assertRaisesRegex(ValueError, "Missing monthly snapshot"):
                import_csv(path, commit=COMMIT)
            rows = [row("2025-01", f"INE{n:09d}", n) for n in range(1, 500)]
            write_csv(path, rows)
            with self.assertRaisesRegex(ValueError, "Unexpected Nifty 500"):
                import_csv(path, commit=COMMIT)

    def test_rejects_invalid_index_or_malformed_isin(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "pit.csv"
            rows = [row("2025-01", f"INE{n:09d}", n) for n in range(1, 501)]
            rows[0]["index_name"] = "NIFTY_50"
            write_csv(path, rows)
            with self.assertRaisesRegex(ValueError, "Unexpected index"):
                import_csv(path, commit=COMMIT)
            rows[0]["index_name"] = "NIFTY_500"
            rows[0]["isin"] = "BAD"
            write_csv(path, rows)
            with self.assertRaisesRegex(ValueError, "Invalid ISIN"):
                import_csv(path, commit=COMMIT)


if __name__ == "__main__":
    unittest.main()
