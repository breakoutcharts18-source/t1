"""Incremental public concall index for GitHub Pages. Only metadata and brief
page references go to Pages. No source PDFs, broker records or API tokens.
"""
import datetime as dt
import hashlib
import html
import json
from pathlib import Path
import re
import shutil
import time
import urllib.parse
import urllib.request
import urllib.error
import urllib.robotparser
from call_reader import read_pdf,interpret,period_end
from research import IST,NoRedirect

ORIGIN='https://breakoutcharts18-source.github.io/t1/data/'
UPSTREAM='prasoonvj-del/concalls'
RAW='https://raw.githubusercontent.com/'+UPSTREAM+'/'
BSE='https://www.bseindia.com/xml-data/corpfiling/'
PAGES={
 'DIVISLAB':('https://www.divislabs.com/investor-relations/statutory-communication/',
   {'Q2 FY27':'https://www.divislabs.com/wp-content/uploads/2026/11/Transcript-of-Q2FY27-Earnings-Conference-Call-held-on-07.11.2026.pdf'}),
 'ROSSARI':('https://www.rossari.com/announcement-2/',
   {'Q2 FY27':'https://www.rossari.com/wp-content/uploads/2026/10/Q2-FY27-Earnings-Conference-call-Transcript-19th-October-2026.pdf'})
}
VER=2
# The Pages workflow gives this stage 185 seconds; keep a safety margin.
MAX_PROCESS_SECONDS=140
MAX_ATTEMPTS_PER_RUN=64
UA='BreakoutChartsResearch/1.0 (+https://breakoutcharts18-source.github.io/terminal/)'
opener=urllib.request.build_opener(NoRedirect())
rules={}
def get(url,limit=9_000_000,timeout=8):
    with opener.open(urllib.request.Request(url,headers={'User-Agent':UA}),timeout=timeout) as res:
        data=res.read(limit+1)
    if len(data)>limit:raise ValueError('Oversize response')
    return data

def allowed(url):
    host=urllib.parse.urlsplit(url).netloc
    if host not in rules:
        parser=urllib.robotparser.RobotFileParser()
        try:parser.parse(get('https://'+host+'/robots.txt',500000,5).decode('utf-8','replace').splitlines())
        except urllib.error.HTTPError as e:
            if e.code==404:parser.parse([])
            else:parser.disallow_all=True
        except Exception:parser.disallow_all=True
        rules[host]=parser
    return rules[host].can_fetch(UA,url)

def build_index(directory,library,today):
    mapped={};ids={}
    for code,company in directory.items():
        if not re.fullmatch(r'\d{6}',code) or not isinstance(company,dict):continue
        sym=company.get('id') or ''
        if re.fullmatch('[A-Z0-9][A-Z0-9&_.-]{0,39}',sym):
            ids[sym]=code if sym not in ids else None
    for key,x in library['calls'].items():
        code=x.get('code','');sym=directory.get(code,{}).get('id')
        if not sym or ids.get(sym)!=code:continue
        period=x.get('quarter','')
        m=re.fullmatch(r'Q([1-4]) FY(\d\d)',period)
        if not m or key!=x.get('id') or not key.startswith(code+'_'):continue
        try:day=dt.date.fromisoformat(x['date'])
        except (KeyError,ValueError,TypeError):continue
        ended=period_end(int(m[1]),2000+int(m[2]))
        if not ended<day<=today or day-ended>dt.timedelta(days=135):continue
        fn=x.get('pdf') or ''
        if not re.fullmatch(r'[A-Fa-f0-9-]{36}\.pdf',fn) or key!=code+'_'+fn[:-4]:continue
        path=x.get('summary') or ''
        if path and (not re.fullmatch(r'summaries/[^/\\\x00-\x1f]{1,120}/[^/\\\x00-\x1f]{1,210}\.md',path) or '..' in path or not path.endswith(' - '+period+'.md')):path=''
        pdf=x.get('pdf_url') or BSE+'AttachHis/'+fn
        if pdf not in (BSE+'AttachHis/'+fn,BSE+'AttachLive/'+fn):continue
        row={'date':day.isoformat(),'period':period,'file':fn,'bucket':'Live' if 'AttachLive' in pdf else 'His','code':code}
        if path:row['note']=path
        by_period=mapped.setdefault(sym,{})
        old=by_period.get(period)
        if not old or old['date']<row['date'] or (old['date']==row['date'] and path):by_period[period]=row
    return {s:sorted(groups.values(),key=lambda r:r['date'],reverse=True)[:12] for s,groups in mapped.items()}

def issuer_docs(sym):
    url,fallback=PAGES[sym]
    found=dict(fallback)
    try:
        if not allowed(url):return found
        doc=html.unescape(get(url,4_000_000).decode('utf-8','replace'))
        for link,label in re.findall(r'<a\b[^>]*?href=["\x27]([^"\x27]+)["\x27][^>]*>(.{0,600}?)</a>',doc,re.I|re.S):
            loc=urllib.parse.urljoin(url,link)
            if not loc.startswith(url.split('/')[0]+'//'+url.split('/')[2]+'/wp-content/uploads/') or not loc.lower().endswith('.pdf'):continue
            title=re.sub(r'[^a-z0-9]','',(link+' '+label).lower())
            if 'transcript' not in title or 'agm' in title:continue
            m=re.search(r'q([1-4])fy(?:20)?(\d\d)',title)
            if m:found.setdefault('Q'+m[1]+' FY'+m[2],loc)
    except Exception as e:print('Issuer index',sym,type(e).__name__)
    return found

def get_catalog(today):
    sha=json.loads(get('https://api.github.com/repos/'+UPSTREAM+'/branches/data',4_000_000))['commit']['sha']
    if not re.fullmatch('[0-9a-f]{40}',sha):raise ValueError('Unexpected revision')
    root=RAW+sha+'/data/'
    directory=json.loads(get(root+'directory.json'))
    items=build_index(directory,json.loads(get(root+'library.json',18_000_000,20)),today)
    if len(items)<500:raise ValueError('Short source')
    return sha,items

def evidence(sym,item,pdf):
    raw=get(pdf)
    text=read_pdf(raw)
    intro=re.sub('[^a-z0-9]','',text[:12000].lower())
    # Do not join a PDF to a ticker merely on filename or a text keyword.
    if (item['code'] not in intro and re.sub('[^a-z0-9]','',sym.lower()) not in intro) or 'transcript' not in intro:
        raise ValueError('Issuer or transcript mismatch')
    p=item['period']
    fy=int(p[-2:])
    pattern=p[:2].lower()+r'(?:and)?(?:h[12]|9m|fy)?(?:fy)?(?:20)?(?:'+str(fy-1)+r')?'+p[-2:]
    if not re.search(pattern,intro):
        raise ValueError('Call period mismatch')
    result=interpret(text,item['date'])
    if not result['evidence']:raise ValueError('No attributable evidence')
    result.update({'file':item['file'],'date':item['date'],'pdf':pdf,'sha':hashlib.sha256(raw).hexdigest(),'version':VER})
    return result

def previous():
    try:
        data=json.loads(get(ORIGIN+'concall-index.json',12_000_000,12))
        if data.get('schema')==1 and isinstance(data.get('companies'),dict):return data
    except Exception as e:print('Previous call index',type(e).__name__)
    return {}

def write_json_atomic(dest,data):
    dest.parent.mkdir(parents=True,exist_ok=True)
    temporary=dest.with_suffix(dest.suffix+'.tmp')
    temporary.write_text(json.dumps(data,ensure_ascii=False,separators=(',',':')),encoding='utf8')
    temporary.replace(dest)

def build(dest):
    today=dt.datetime.now(IST).date()
    previous_data=previous()
    try:rev,companies=get_catalog(today)
    except Exception as e:
        print('Call directory unavailable',type(e).__name__)
        if not previous_data:return
        previous_data['retained']=True
        write_json_atomic(dest,previous_data)
        return
    if len(companies)<len(previous_data.get('companies',{}))*.75:
        previous_data['retained']=True
        write_json_atomic(dest,previous_data)
        return
    old={(s,x['file']):x for s,calls in previous_data.get('companies',{}).items() for x in calls}
    queue=[]
    for sym,calls in companies.items():
        for i,item in enumerate(calls):
            last=old.get((sym,item['file']),{})
            if last.get('period')!=item['period']:last={}
            if last.get('bucket')=='His':item['bucket']='His'
            prior=last.get('report',{})
            if prior.get('version')==VER and prior.get('file')==item['file'] and prior.get('date')==item['date']:
                item['report']=prior
            elif last.get('retry','')>today.isoformat() and last.get('version')==VER:
                item.update({k:last[k] for k in ('retry','version')})
            else:queue.append((sym,i,item))
    queue.sort(key=lambda t:(t[0] in PAGES,-t[1],t[2]['date']),reverse=True)
    print('Call directory',len(companies),'companies',sum('note' in x for a in companies.values() for x in a),'AI note links, pending',len(queue))
    deadline=time.monotonic()+MAX_PROCESS_SECONDS
    tried=0;complete=0;blocked=False;issuer={};last=0;failures={}
    if not shutil.which('pdftotext'):print('Call reader unavailable: pdftotext missing')
    for sym,i,row in queue:
        if time.monotonic()>deadline or tried>=MAX_ATTEMPTS_PER_RUN or not shutil.which('pdftotext'):break
        if sym in PAGES and sym not in issuer:issuer[sym]=issuer_docs(sym)
        direct=issuer.get(sym,{}).get(row['period'])
        sources=[direct] if direct else []
        if not blocked:sources.append(BSE+'Attach'+row['bucket']+'/'+row['file'])
        if not sources:continue
        tried+=1
        for url in sources:
            if not allowed(url):
                if url.startswith(BSE):blocked=True
                failures['robots or unavailable']=failures.get('robots or unavailable',0)+1
                continue
            time.sleep(max(0,1.25-(time.monotonic()-last)));last=time.monotonic()
            try:
                report=evidence(sym,row,url)
                row['report']=report
                if url.startswith(BSE+'AttachHis/'):row['bucket']='His'
                print('Attributed transcript',sym,row['period'],[a['topic'] for a in report['evidence']],len(report['goals']),'comparable targets')
                complete+=1;break
            except Exception as exc:
                code=getattr(exc,'code',0)
                if code==404 and url.startswith(BSE+'AttachLive/'):
                    sources.append(BSE+'AttachHis/'+row['file'])
                if url.startswith(BSE) and code in (401,403,429):blocked=True
                reason=type(exc).__name__+' '+str(code or (str(exc)[:44] if isinstance(exc,ValueError) else ''))
                failures[reason]=failures.get(reason,0)+1
                if sym in PAGES:print('Call source',sym,row['period'],url.split('/')[2],reason)
        if 'report' not in row:
            row['retry']=(today+dt.timedelta(days=2)).isoformat()
            row['version']=VER
    print('Concall processing',complete,'new,',tried,'attempts,',failures)
    data={'schema':1,'rev':rev,'upstream':UPSTREAM,'note_license_status':'unverified','checked':dt.datetime.now(IST).isoformat(timespec='minutes'),'companies':companies}
    write_json_atomic(dest,data)

if __name__=='__main__':
    import sys
    build(Path(sys.argv[1]))
