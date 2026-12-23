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

def build_index(directory,library,today,upstream_rev):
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
        if path:
            row['note']=path
            row['note_url']='https://github.com/'+UPSTREAM+'/blob/'+upstream_rev+'/'+urllib.parse.quote(path,safe='/')
            row['summary_provider']=UPSTREAM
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
    items=build_index(directory,json.loads(get(root+'library.json',18_000_000,20)),today,sha)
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
    """Publish metadata and links to summaries already published by the upstream GitHub provider.

    T1 does not generate, rewrite, or republish third-party summary text. Repositories
    without an explicit content licence are linked at their pinned upstream revision.
    """
    today=dt.datetime.now(IST).date()
    try:
        rev,companies=get_catalog(today)
    except Exception as e:
        print('Published concall catalogue unavailable',type(e).__name__)
        prior=previous()
        if not prior:return
        prior['retained']=True
        prior['summary_mode']='external_published_only'
        prior['ai_status']={'status':'not_used','reason':'T1 does not generate summaries'}
        write_json_atomic(dest,prior)
        return
    prior=previous()
    if len(companies)<len(prior.get('companies',{}))*.75:
        prior['retained']=True
        prior['summary_mode']='external_published_only'
        prior['ai_status']={'status':'not_used','reason':'T1 does not generate summaries'}
        write_json_atomic(dest,prior)
        return
    rows=[item for calls in companies.values() for item in calls]
    linked=sum(bool(x.get('note_url')) for x in rows)
    data={
        'schema':1,
        'rev':rev,
        'upstream':UPSTREAM,
        'summary_mode':'external_published_only',
        'summary_source':'Published GitHub Markdown summaries; opened at pinned upstream commit',
        'note_license_status':'unverified',
        'ai_status':{'status':'not_used','reason':'T1 only indexes third-party published summaries; no AI calls are made'},
        'checked':dt.datetime.now(IST).isoformat(timespec='minutes'),
        'companies':companies,
        'coverage':{'companies':len(companies),'call_items':len(rows),'published_summary_links':linked,'unlinked_call_items':len(rows)-linked}
    }
    write_json_atomic(dest,data)
    print('Published external concall index:',len(companies),'companies,',len(rows),'calls,',linked,'published summary links; no AI or PDF processing')

if __name__=='__main__':
    import sys
    build(Path(sys.argv[1]))
