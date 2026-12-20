"""Resolve exchange trading days and obtain exact-date Nifty 500 price index pairs.
The benchmark stays on the runner. Only matched aggregate returns go to Pages.
"""
import csv
import datetime as dt
import io
import json
import math
import concurrent.futures
import sys
import time
import urllib.request

IST=dt.timezone(dt.timedelta(hours=5,minutes=30))
HOSTS=('archives.nseindia.com','nsearchives.nseindia.com')
BENCHMARK=['https://'+h+'/content/indices/' for h in HOSTS]+['https://www.niftyindices.com/Daily_Snapshot/']
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args):
        return None

def read(url,accept='text/csv',timeout=7):
    req=urllib.request.Request(url,headers={'User-Agent':'BreakoutCharts-Research/1.0','Accept':accept})
    with urllib.request.build_opener(NoRedirect()).open(req,timeout=timeout) as res:
        raw=res.read(4000001)
    if len(raw)>4000000:
        raise ValueError('Oversize input')
    return raw

def parse_index(raw,date):
    table=csv.reader(io.StringIO(raw.decode('utf-8-sig'),newline=''),strict=True)
    cols=[k.strip().lower() for k in next(table)]
    key,stamp,o,c=[cols.index(k) for k in ['index name','index date','open index value','closing index value']]
    found=[]
    for row in table:
        if len(row)!=len(cols) or row[key].strip().upper()!='NIFTY 500':
            continue
        if dt.datetime.strptime(row[stamp].strip(),'%d-%m-%Y').date()!=date:
            raise ValueError('Wrong index day')
        pair=[float(row[k].strip()) for k in (o,c)]
        if not all(math.isfinite(x) and x>0 for x in pair):
            raise ValueError('Invalid benchmark')
        found.append(pair)
    if len(found)!=1:
        raise ValueError('Expected one Nifty 500 row')
    return found[0]

def calendar(raw):
    doc=json.loads(raw)
    rows=doc.get('CM',[])
    years={}
    for item in rows:
        d=dt.datetime.strptime(item['tradingDate'],'%d-%b-%Y').date()
        if d.year<2026 or d.weekday()>4:
            continue
        years.setdefault(str(d.year),set()).add(d.isoformat())
    return {y:sorted(v) for y,v in years.items() if 8<=len(v)<=30}

def index_series(days,seconds=120):
    # Only public exchange report URLs are accepted. Empty pairs stay missing.
    limit=time.monotonic()+seconds
    def pair(day):
        date=dt.date.fromisoformat(day)
        for base in BENCHMARK[:2]:
            if time.monotonic()>limit:
                break
            try:
                raw=read(base+date.strftime('ind_close_all_%d%m%Y.csv'),timeout=5)
                return day,parse_index(raw,date)
            except Exception:
                pass
        return day,None
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        return {d:values for d,values in pool.map(pair,reversed(days)) if values}

def years():
    for host in ('www.nseindia.in','www.nseindia.com'):
        try:
            found=calendar(read('https://'+host+'/api/holiday-master?type=trading','application/json'))
            if found:
                return found
        except Exception:
            pass
    return {}

if __name__=='__main__' and sys.argv[1:]==['index']:
    print(json.dumps(index_series(json.load(sys.stdin))))
elif __name__=='__main__' and sys.argv[1:]==['calendar']:
    print(json.dumps(years()))
elif __name__=='__main__':
    date=dt.date(2026,12,17)
    for base in BENCHMARK:
        try:
            result=parse_index(read(base+date.strftime('ind_close_all_%d%m%Y.csv')),date)
            print('Benchmark verified',base,date)
        except Exception as e:
            print('Benchmark unavailable',base,type(e).__name__,str(e)[:75])
    for host in ('www.nseindia.com','www.nseindia.in'):
        try:
            found=calendar(read('https://'+host+'/api/holiday-master?type=trading','application/json'))
            print('Cash calendar',host,found)
        except Exception as e:
            print('Calendar unavailable',host,type(e).__name__,str(e)[:60])
