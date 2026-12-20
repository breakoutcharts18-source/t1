"""Unit tests for Phase 1 Data Health & Integrity Gate generator."""
import shutil
import tempfile
import unittest
from pathlib import Path

import duckdb

from archive import SOURCE, atomic, digest
from data_health import generate_data_health


def _make_archive(root: Path, *, bad_ohlc: bool = False, dup_eq: bool = False,
                  bad_deliv: bool = False, thin_post2012: bool = False) -> None:
    root.mkdir(parents=True, exist_ok=True)
    (root / 'spill').mkdir(exist_ok=True)
    (root / 'delivery' / 'nse' / 'year=2010').mkdir(parents=True, exist_ok=True)
    tmp_dir = root / '_tmp'
    tmp_dir.mkdir(exist_ok=True)

    with duckdb.connect() as con:
        rows = [
            ('2010-01-04', 'AAA', 'INE001A01010', 'EQ', 100.0, 105.0, 99.0, 104.0, 10000, 1040000.0, 1.0, 104.0),
            ('2010-01-05', 'AAA', 'INE001A01010', 'EQ', 104.0, 108.0, 103.0, 107.0, 12000, 1284000.0, 1.0, 107.0),
            ('2013-01-02', 'AAA', 'INE001A01010', 'EQ', 104.0, 108.0, 103.0, 107.0, 12000, 1284000.0, 1.0, 107.0),
        ]
        if bad_ohlc:
            rows.append(('2013-01-02', 'BBB', 'INE002A01010', 'EQ', 100.0, 95.0, 101.0, 98.0, 5000, 490000.0, 1.0, 98.0))
        if dup_eq:
            rows.append(('2013-01-02', 'AAA', 'INE001A01010', 'EQ', 104.0, 108.0, 103.0, 107.0, 12000, 1284000.0, 1.0, 107.0))
        n_syms = 10 if thin_post2012 else 500
        for i in range(n_syms):
            sym = f'S{i:03d}'
            isin = f'INE{i:03d}B01010'
            for dt in ('2010-01-04', '2010-01-05', '2013-01-02'):
                rows.append((dt, sym, isin, 'EQ', 50.0, 52.0, 49.0, 51.0, 2000, 102000.0, 1.0, 51.0))

        con.execute("""
            CREATE TABLE p (
              date DATE, symbol VARCHAR, isin VARCHAR, series VARCHAR,
              open DOUBLE, high DOUBLE, low DOUBLE, close DOUBLE,
              volume DOUBLE, turnover DOUBLE, adj_factor_cumulative DOUBLE, adj_close DOUBLE
            )
        """)
        con.executemany("INSERT INTO p VALUES (CAST(? AS DATE),?,?,?,?,?,?,?,?,?,?,?)", rows)

        con.execute("CREATE TABLE a (symbol VARCHAR, ex_date DATE, type VARCHAR, ratio_num DOUBLE, ratio_den DOUBLE, cash_amount DOUBLE, record_date DATE, raw_subject VARCHAR)")
        con.execute("INSERT INTO a VALUES ('AAA', DATE '2013-01-02', 'demerger', NULL, NULL, NULL, NULL, 'Test demerger')")

        con.execute("CREATE TABLE u (rebalance_date DATE, isin VARCHAR, rank INT, valid_to DATE)")
        con.execute("INSERT INTO u VALUES (DATE '2013-01-02', 'INE001A01010', 1, DATE '2013-12-31')")

        con.execute("CREATE TABLE sh (isin VARCHAR, symbol VARCHAR, valid_from DATE, valid_to DATE)")
        con.execute("INSERT INTO sh VALUES ('INE001A01010', 'AAA', DATE '2010-01-01', DATE '2013-12-31')")

        files = {}

        def save_cas(logical_name: str, sql: str):
            fp = tmp_dir / logical_name.replace('/', '_')
            con.execute(f"COPY ({sql}) TO '{fp}' (FORMAT PARQUET)")
            key = digest(fp)
            shutil.move(str(fp), str(root / (key + '.parquet')))
            files[logical_name] = key

        for yr in (2010, 2011, 2012, 2013):
            save_cas(f'prices_adjusted/nse_{yr}.parquet', f"SELECT * FROM p WHERE extract(year FROM date) = {yr}")
            save_cas(f'actions/nse_{yr}.parquet', f"SELECT * FROM a WHERE extract(year FROM ex_date) = {yr}")
        save_cas('universe/nse_liquid.parquet', 'SELECT * FROM u')
        save_cas('symbol_history/nse.parquet', 'SELECT * FROM sh')

        con.execute("CREATE TABLE d (date DATE, symbol VARCHAR, series VARCHAR, volume DOUBLE, delivery_qty DOUBLE, delivery_pct DOUBLE)")
        d_rows = [
            ('2010-01-04', 'AAA', 'EQ', 10000.0, 15000.0 if bad_deliv else 4500.0, 150.0 if bad_deliv else 45.0),
            ('2010-01-05', 'AAA', 'EQ', 12000.0, 6000.0, 50.0),
        ]
        con.executemany("INSERT INTO d VALUES (CAST(? AS DATE),?,?,?,?,?)", d_rows)
        d_rel = 'delivery/nse/year=2010/nse_2010.parquet'
        d_tmp = tmp_dir / 'deliv_2010.parquet'
        con.execute(f"COPY d TO '{d_tmp}' (FORMAT PARQUET)")
        d_sha = digest(d_tmp)
        shutil.move(str(d_tmp), str(root / (d_sha + '.parquet')))

    shutil.rmtree(tmp_dir)
    manifest = {'source': SOURCE, 'revision': 'a' * 40, 'provider_updated': '2026-12-18T00:00:00Z', 'files': files}
    eq_n = 1 + n_syms + (1 if dup_eq else 0) + (1 if bad_ohlc else 0)
    audit = {
        'first': '2010-01-04',
        'last': '2013-01-02',
        'session_counts': {'2010-01-04': 1 + n_syms, '2010-01-05': 1 + n_syms, '2013-01-02': eq_n},
        'eq_symbols': 1 + n_syms + (1 if bad_ohlc else 0),
        'membership_dates': 1,
        'identity_rows': 1,
    }
    atomic(root / 'accepted.json', {'manifest': manifest, 'audit': audit})
    atomic(root / 'delivery_manifest.json', {
        'revision': 'a' * 40,
        'files': {d_rel: d_sha},
    })


class DataHealthGateTests(unittest.TestCase):
    def test_clean_archive_passes_all_gates(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / 'cache'
            _make_archive(root)
            out = Path(tmp) / 'data_health.json'
            rep = generate_data_health(root, out)
            self.assertTrue(rep['all_gates_passed'], rep['gates'])
            self.assertEqual(rep['integrity']['bad_ohlc_all_series'], 0)
            self.assertEqual(rep['integrity']['duplicate_eq_keys'], 0)
            self.assertEqual(rep['integrity']['corporate_actions_by_type']['demerger'], 1)
            self.assertTrue(rep['delivery']['available'])
            self.assertEqual(rep['delivery']['bad_pct_rows'], 0)
            raw = out.read_text()
            self.assertNotIn('INE001A01010', raw)
            self.assertNotIn('S001', raw)

    def test_catches_bad_ohlc_duplicates_delivery_and_thin_dates(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / 'cache'
            _make_archive(root, bad_ohlc=True, dup_eq=True, bad_deliv=True, thin_post2012=True)
            rep = generate_data_health(root, Path(tmp) / 'dh.json')
            self.assertFalse(rep['all_gates_passed'])
            self.assertFalse(rep['gates']['zero_bad_ohlc_eq_be_bz'])
            self.assertFalse(rep['gates']['zero_duplicate_eq_keys'])
            self.assertFalse(rep['gates']['delivery_bounds_valid'])
            self.assertFalse(rep['gates']['no_thin_dates_post2012'])


if __name__ == '__main__':
    unittest.main()
