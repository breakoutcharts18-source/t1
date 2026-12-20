"""Check the public mirror on the scheduled Pages build. Publish integrity metadata and recent NSE listing dates."""
import csv
import datetime as dt
import hashlib
import io
import json
import pathlib
import re
import subprocess
import sys
import urllib.request

REPO='SandeepMandhan/ekdost-nse-data'
ROOT='https://raw.githubusercontent.com/'+REPO+'/'
FEEDS={
    'industry':('meta/industry.csv','symbol,industry',300),
    'events':('events/events.csv','date,symbol,kind,text',1),
    'pledge':('pledge/pledge.csv','symbol,date,promoter_pct,pledged_pct_of_promoter,pledged_pct_of_total',300),
    'announcements':('announcements/ann.csv','date,symbol,subject,text,link',500)
}
IST=dt.timezone(dt.timedelta(hours=5,minutes=30))

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args):
        return None

def get(url):
    req=urllib.request.Request(url,headers={'User-Agent':'BreakoutCharts-Research/1.0'})
    with urllib.request.build_opener(NoRedirect()).open(req,timeout=20) as res:
        raw=res.read(24000001)
    if len(raw)>24000000:
        raise ValueError('Input too large')
    return raw

def check(raw,kind):
    _,columns,minimum=FEEDS[kind]
    rows=csv.reader(io.StringIO(raw.decode('utf-8-sig'),newline=''),strict=True)
    header=next(rows)
    if header!=columns.split(','):
        raise ValueError('Unexpected columns')
    sym=header.index('symbol')
    date=header.index('date') if 'date' in header else None
    count=0
    latest=''
    for row in rows:
        if len(row)!=len(header) or not re.fullmatch(r'[A-Z0-9&_.-]{1,40}',row[sym]):
            continue
        if date is not None:
            try:
                stamp=dt.date.fromisoformat(row[date]).isoformat()
            except ValueError:
                continue
            latest=max(stamp,latest)
        count+=1
    if count<minimum:
        raise ValueError('Coverage too small')
    return {'rows':count,'latest':latest,'sha256':hashlib.sha256(raw).hexdigest()}

LIST='https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv'

def listings(raw,day,minimum=1000):
    reader=csv.reader(io.StringIO(raw.decode('utf-8-sig'),newline=''),strict=True)
    cols=[v.strip().upper() for v in next(reader)]
    sy,series,listed=[cols.index(v) for v in ['SYMBOL','SERIES','DATE OF LISTING']]
    recent={}
    seen=set()
    for row in reader:
        if len(row)!=len(cols) or row[series].strip()!='EQ':
            continue
        s=row[sy].strip()
        if not re.fullmatch(r'[A-Z0-9&_.-]{1,40}',s):
            continue
        try:
            date=dt.datetime.strptime(row[listed].strip(),'%d-%b-%Y').date()
        except ValueError:
            continue
        if s in seen:
            raise ValueError('Duplicate EQ listing')
        seen.add(s)
        if 0<=(day-date).days<=220:
            recent[s]=date.isoformat()
    if len(seen)<minimum:
        raise ValueError('Incomplete listing file')
    return recent

def revision():
    try:
        sha=json.loads(get('https://api.github.com/repos/'+REPO+'/commits/main'))['sha']
        if re.fullmatch('[a-f0-9]{40}',sha):
            return sha
    except Exception as exc:
        print('Research API metadata unavailable',type(exc).__name__)
    # The anonymous API quota is shared on some runners. Resolve the public
    # ref via Git and still validate each feed at a single immutable revision.
    row=subprocess.check_output(['git','ls-remote','--refs','https://github.com/'+REPO+'.git',
                                 'refs/heads/main'],timeout=18,text=True).strip()
    match=re.fullmatch(r'([a-f0-9]{40})\s+refs/heads/main',row)
    if not match:
        raise ValueError('Unexpected public ref')
    return match[1]

def build(dest):
    now=dt.datetime.now(IST).isoformat(timespec='seconds')
    result={'schema':2,'checked':now,'feeds':{}}
    try:
        rev=revision()
        if not re.fullmatch('[a-f0-9]{40}',rev):
            raise ValueError('Bad revision')
        result['revision']=rev
        status=json.loads(get(ROOT+rev+'/status.json'))
        result['updated']=status['updated']
        result['session']=json.loads(get(ROOT+rev+'/meta/latest.json'))['date']
        for k,(path,_,_) in FEEDS.items():
            try:
                meta=check(get(ROOT+rev+'/'+path),k)
                meta['ok']=status['parts'].get(k)=='ok'
                result['feeds'][k]=meta
                print('Research feed',k,meta['rows'],'dated through',meta['latest'],'source ok',meta['ok'])
            except Exception as exc:
                print('Research feed',k,'unavailable',type(exc).__name__)
    except Exception as exc:
        print('Research revision unavailable',type(exc).__name__)
    for url in [LIST,LIST.replace('nsearchives.', 'archives.')]:
        try:
            result['listings']=listings(get(url),dt.date.fromisoformat(now[:10]))
            print('NSE recent listings',len(result['listings']))
            break
        except Exception as exc:
            print('NSE listing dates unavailable',type(exc).__name__)
    dest.parent.mkdir(parents=True,exist_ok=True)
    dest.write_text(json.dumps(result,separators=(',',':')),encoding='utf-8')
    print('Research feed validation',len(result['feeds']),'of',len(FEEDS),'prices through',result.get('session'))

if __name__=='__main__':
    build(pathlib.Path(sys.argv[1]))
