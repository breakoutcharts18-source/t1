"""Only pinned CSV input goes into the study. Keep source prices off Pages."""
import csv
import datetime as dt
import io
import json
import math
import zipfile
from xml.etree import ElementTree
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'validation'))
from sources import index_series

START, END = '2020-10-01', '2026-12-18'
root = Path('inputs')
bhav = root / 'bhav'


def source(p):
    if p.is_symlink() or not p.is_file() or p.stat().st_size > 3000000:
        raise ValueError('invalid file ' + p.name)
    data=p.read_bytes()
    if p.name=='nse-sec-bhavdata-full-2022-08-08.csv':
        return august_report(data)
    return data


def _col_index(cell_ref):
    idx = 0
    for ch in cell_ref:
        if 'A' <= ch <= 'Z':
            idx = idx * 26 + (ord(ch) - 64)
        else:
            break
    return idx - 1


def august_report(data):
    # This pinned report is an Excel workbook encoded as Latin-1 text.
    # Read only the two bounded XML parts and never extract or run content.
    raw=data.decode('utf-8').encode('latin-1')
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        def xml(part):
            with z.open(part) as fh:
                blob = fh.read(4_000_001)
            if len(blob) > 4_000_000:
                raise ValueError('oversized sheet')
            return ElementTree.fromstring(blob)
        strings=[''.join(el.itertext()).strip() for el in xml('xl/sharedStrings.xml')]
        out=io.StringIO()
        writer=csv.writer(out,lineterminator='\n')
        for row in xml('xl/worksheets/sheet1.xml').findall('.//{*}row'):
            fields=['']*11
            for cell in row:
                i=_col_index(cell.attrib.get('r',''))
                if not 0<=i<len(fields):
                    continue
                value=cell.findtext('{*}v','')
                fields[i]=strings[int(value)] if cell.get('t')=='s' else value
            writer.writerow(fields)
        result=out.getvalue().encode()
        assert report(result)=='2022-08-08' and result.count(b',EQ,08-Aug-2022,')>1000
        return result


def day(value):
    return dt.datetime.strptime(value.strip(), '%d-%b-%Y').date().isoformat()


def report(raw):
    # On closed dates certain filenames refer to the last open session.
    # The individual records, including every security date, are checked in prices.cjs.
    it = csv.reader(io.StringIO(raw.decode('utf-8-sig'), newline=''), skipinitialspace=True)
    h = [s.strip() for s in next(it)]
    if h[:3] != ['SYMBOL','SERIES','DATE1']:
        raise ValueError('bad schema')
    return day(next(it)[2])


def benchmark(raw):
    rows = csv.reader(io.StringIO(raw.decode('utf-8-sig', errors='replace'), newline=''),skipinitialspace=True)
    d = day(next(rows)[1])
    for r in rows:
        if len(r)>=7 and r[1].upper().strip()=='NIFTY 500':
            prev,o,c = [float(r[i]) for i in (2,3,6)]
            if not all(v>0 and math.isfinite(v) for v in (prev,o,c)):
                raise ValueError('invalid index')
            return d,prev,[o,c]
    raise ValueError('missing Nifty 500')


def restore(d):
    raise RuntimeError(
        'Missing pinned local bhavcopy for ' + d +
        '; direct exchange network fetches were removed from validation/sources.py.'
    )


def run():
    bhav.mkdir(parents=True,exist_ok=True)
    (root/'meta').mkdir(exist_ok=True)
    (root/'meta/corpactions.csv').write_bytes(source(Path('recent/meta/corpactions.csv')))
    dates={}
    for p in sorted(Path('earlier').glob('20??/*.csv')):
        try:
            d=report(source(p))
        except (ValueError, IndexError, StopIteration, csv.Error):
            print('Skipped non-report',p.name)
            continue
        if START<=d<='2025-12-31' and (d not in dates or p.name.endswith(d+'.csv')):
            dates[d]=p
    for p in sorted(Path('recent/bhav').glob('sec_bhavdata_full_*.csv')):
        d=report(source(p))
        if START<=d<=END:
            dates[d]=p
    index={}
    for p in sorted(Path('series').glob('20??/*.csv')):
        try:
            d,prev,pair=benchmark(source(p))
        except (ValueError, IndexError, StopIteration, csv.Error):
            continue
        if START<=d<=END:
            index[d]=(prev,pair)
    assert len(index)>1100 and len(dates)>1450, (len(index),len(dates))
    all_days=sorted(set(dates)|set(index)|{'2022-03-07','2025-02-01','2026-02-01'})
    close=None
    days={}
    for d in all_days:
        raw=source(dates[d]) if d in dates else restore(d)
        (bhav/dt.date.fromisoformat(d).strftime('sec_bhavdata_full_%d%m%Y.csv')).write_bytes(b'\n'.join(raw.splitlines())+b'\n')
        if d in index:
            prev,pair=index[d]
            if close and abs(prev-close)>.051:
                print('Recheck index bridge',d)
                close=None
                continue
            days[d]=pair
            close=pair[1]
        else:
            close=None
    needed=[d for d in all_days if d>'2021-12-18' and d not in days]
    print('Trading dates',len(all_days),'through',all_days[-1],'Nifty dates to add',len(needed))
    parquet_path = Path('_sources/nifty500-benchmark/data/INDICES/NIFTY_500.parquet')
    if needed and parquet_path.is_file():
        days.update(index_series(needed, parquet_path))
        needed=[d for d in needed if d not in days]
        print('Index gaps left',len(needed),needed[:8])
    (root/'bench.json').write_text(json.dumps(days))
    assert len(needed)<=8, 'Incomplete benchmark'


if __name__=='__main__':
    run()
