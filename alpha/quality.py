"""Validate the complete snapshot before switching the private research pointer."""
import datetime as dt
import json
import re
from pathlib import Path

import duckdb
from archive import SOURCE, atomic, digest

MIN_EQ = 500


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def connect(root, manifest):
    require(manifest['source']==SOURCE and re.fullmatch('[0-9a-f]{40}', manifest['revision']), 'Unknown source')
    files=manifest['files']
    years=sorted(int(k[-12:-8]) for k in files if re.fullmatch(r'prices_adjusted/nse_\d{4}\.parquet',k))
    require(years and years==list(range(2010,years[-1]+1)), 'Annual coverage')
    con=duckdb.connect()
    con.execute("SET threads=3; SET memory_limit='2500MB'; SET preserve_insertion_order=false")
    con.execute('SET temp_directory=?',[str(root/'spill')])
    for view, names in [
        ('prices',[f'prices_adjusted/nse_{y}.parquet' for y in years]),
        ('actions',[f'actions/nse_{y}.parquet' for y in years]),
        ('membership',['universe/nse_liquid.parquet']),
        ('identity_map',['symbol_history/nse.parquet'])]:
        paths=[]
        for name in names:
            key=files[name]
            require(re.fullmatch('[0-9a-f]{64}',key),'Invalid file key')
            file=root/(key+'.parquet')
            require(digest(file)==key,'Corrupt partition '+name)
            paths.append(str(file))
        con.read_parquet(paths,union_by_name=True).create_view(view)
    return con


def guard(old, new):
    for day,n in old.items():
        require(day in new and new[day]>=n*.95,'Missing or reduced historical session '+day)


def inspect(con):
    def rows(sql):
        return con.execute(sql).fetchall()
    def count(sql):
        return rows(sql)[0][0]
    con.execute("""CREATE TEMP VIEW eq AS SELECT * FROM prices WHERE series='EQ'""")
    invalid=count("""SELECT count(*) FROM eq WHERE date IS NULL OR symbol IS NULL OR trim(symbol)=''
      OR NOT coalesce(isfinite(open) AND isfinite(high) AND isfinite(low) AND isfinite(close)
      AND low>0 AND low<=least(open,close) AND high>=greatest(open,close)
      AND isfinite(volume) AND volume>0 AND isfinite(adj_factor_cumulative) AND adj_factor_cumulative>0
      AND isfinite(adj_close) AND adj_close>0
      AND abs(close*adj_factor_cumulative-adj_close)<=greatest(0.0001,abs(adj_close)*1e-7),false)""")
    require(not invalid,f'Invalid OHLCV or adjustment rows: {invalid}')
    for key in ['symbol','isin']:
        require(not rows(f"""SELECT date,{key} FROM eq WHERE {key} IS NOT NULL
            GROUP BY ALL HAVING count(*)>1 LIMIT 1"""),'Duplicate EQ '+key)
    coverage={str(d):n for d,n in rows('SELECT date,count(*) FROM eq GROUP BY date ORDER BY date')}
    thin=[k for k,n in coverage.items() if n<MIN_EQ]
    require(coverage and not any(k>='2013' for k in thin),'Insufficient EQ coverage')
    first,last=min(coverage),max(coverage)
    today=dt.datetime.now(dt.timezone(dt.timedelta(hours=5,minutes=30))).date()
    require(first=='2010-01-04' and last<str(today),'Truncated or provisional archive')
    require(not rows("""SELECT date FROM (SELECT DISTINCT date FROM eq) t
        QUALIFY date-lag(date) OVER(ORDER BY date)>7"""),'Unexplained gap over a week')
    require(not rows("""SELECT rebalance_date FROM membership GROUP BY 1
        HAVING count(*)<>500 OR count(DISTINCT rank)<>500 OR min(rank)<>1 OR max(rank)<>500
        OR count(DISTINCT symbol)<>500 OR (rebalance_date>=DATE '2013-01-01' AND count(DISTINCT isin)<>500)"""),
        'Ambiguous membership snapshot')
    require(not rows("""SELECT * FROM membership WHERE exchange IS DISTINCT FROM 'NSE' OR
        valid_to IS NULL OR rebalance_date IS NULL OR valid_to<rebalance_date LIMIT 1"""),'Invalid membership interval')
    expected=rows("""SELECT min(date) FROM eq WHERE date>=DATE '2013-01-01'
      GROUP BY year(date),month(date) ORDER BY 1""")
    actual=rows("SELECT DISTINCT rebalance_date FROM membership WHERE rebalance_date>=DATE '2013-01-01' ORDER BY 1")
    require(expected==actual,'Rebalance dates disagree with prices')
    require(not rows("""SELECT * FROM identity_map WHERE exchange IS DISTINCT FROM 'NSE' OR isin IS NULL
        OR symbol IS NULL OR valid_from IS NULL OR valid_to IS NULL OR valid_from>valid_to LIMIT 1"""),'Bad identity')
    require(not rows("""SELECT * FROM actions WHERE exchange IS DISTINCT FROM 'NSE' OR symbol IS NULL
        OR ex_date IS NULL OR ex_date>(SELECT max(date) FROM eq) LIMIT 1"""),'Bad action')
    return dict(first=first,last=last,session_counts=coverage,sparse_dates=thin,eq_rows=sum(coverage.values()),
        eq_symbols=count('SELECT count(DISTINCT symbol) FROM eq'),
        eq_missing_isin=count("SELECT count(*) FROM eq WHERE isin IS NULL OR trim(isin)=''"),
        action_rows=count('SELECT count(*) FROM actions'),identity_rows=count('SELECT count(*) FROM identity_map'),
        membership_dates=count('SELECT count(DISTINCT rebalance_date) FROM membership'),
        status='exploratory only | calendar, security type and actions not independently verified')


def accept(root,manifest,report):
    path=root/'accepted.json'
    if path.exists():
        old=json.loads(path.read_text())
        guard(old['audit']['session_counts'],report['session_counts'])
        require(manifest['provider_updated']>=old['manifest']['provider_updated'],'Older provider snapshot')
        for key in ('membership_dates','action_rows','identity_rows'):
            require(report[key]>=old['audit'][key],'Reference coverage fell: '+key)
    snapshot=dict(manifest=manifest,audit=report)
    atomic(root/(manifest['revision']+'.json'),snapshot)
    atomic(path,snapshot)
