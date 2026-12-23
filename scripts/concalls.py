"""Index links to third-party published concall summaries; T1 does not generate summaries."""
import datetime as dt
import json
from pathlib import Path
import re
import urllib.parse
import urllib.request
from call_reader import period_end
from research import IST, NoRedirect

ORIGIN='https://breakoutcharts18-source.github.io/t1/data/'
UPSTREAM='prasoonvj-del/concalls'
RAW='https://raw.githubusercontent.com/'+UPSTREAM+'/'
BSE='https://www.bseindia.com/xml-data/corpfiling/'
UA='BreakoutChartsResearch/1.0 (+https://breakoutcharts18-source.github.io/terminal/)'
opener=urllib.request.build_opener(NoRedirect())

def get(url,limit=9_000_000,timeout=8):
    with opener.open(urllib.request.Request(url,headers={'User-Agent':UA}),timeout=timeout) as res:
        data=res.read(limit+1)
    if len(data)>limit:raise ValueError('Oversize response')
    return data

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
        row={'date':day.isoformat(),'period':period,'file':fn,'bucket':'Live' if 'AttachLive' in pdf else 'His','code':code,'pdf':pdf}
        if path:
            row['note']=path
            row['note_url']='https://github.com/'+UPSTREAM+'/blob/'+upstream_rev+'/'+urllib.parse.quote(path,safe='/')
            row['summary_provider']=UPSTREAM
            model=x.get('model')
            if isinstance(model,str) and re.fullmatch(r'[A-Za-z0-9._:/-]{1,100}',model):
                row['note_model']=model
            for source_key,target_key in (('unverified','note_unverified'),('metrics_unchecked','note_metrics_unchecked')):
                values=x.get(source_key)
                if isinstance(values,list):
                    row[target_key]=[str(v)[:80] for v in values[:30] if isinstance(v,(str,int,float))]
        by_period=mapped.setdefault(sym,{})
        old=by_period.get(period)
        if not old or old['date']<row['date'] or (old['date']==row['date'] and path):by_period[period]=row
    return {s:sorted(groups.values(),key=lambda r:r['date'],reverse=True)[:12] for s,groups in mapped.items()}

def get_catalog(today):
    sha=json.loads(get('https://api.github.com/repos/'+UPSTREAM+'/branches/data',4_000_000))['commit']['sha']
    if not re.fullmatch('[0-9a-f]{40}',sha):raise ValueError('Unexpected revision')
    root=RAW+sha+'/data/'
    directory=json.loads(get(root+'directory.json'))
    items=build_index(directory,json.loads(get(root+'library.json',18_000_000,20)),today,sha)
    if len(items)<500:raise ValueError('Short source')
    return sha,items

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

def external_only_snapshot(prior):
    """Retain previously indexed external links without keeping T1-generated reports."""
    prior = dict(prior or {})
    rev = prior.get('rev') or ''
    companies = prior.get('companies') or {}
    if not isinstance(companies, dict):
        companies = {}
    linked = 0
    rows = 0
    for calls in companies.values():
        if not isinstance(calls, list):
            continue
        for item in calls:
            if not isinstance(item, dict):
                continue
            rows += 1
            item.pop('report', None)
            item.pop('retry', None)
            path = item.get('note') or ''
            period = item.get('period') or ''
            if (re.fullmatch(r'summaries/[^/\\\x00-\x1f]{1,120}/[^/\\\x00-\x1f]{1,210}\.md', path)
                    and '..' not in path and path.endswith(' - '+period+'.md')
                    and re.fullmatch(r'[0-9a-f]{40}', rev)):
                item['note_url'] = 'https://github.com/'+UPSTREAM+'/blob/'+rev+'/'+urllib.parse.quote(path, safe='/')
                item['summary_provider'] = UPSTREAM
            if item.get('note_url'):
                linked += 1
    prior['summary_mode'] = 'external_published_only'
    prior['summary_source'] = 'Previously indexed third-party Markdown summaries; opened at pinned upstream commit'
    prior['summary_providers'] = [UPSTREAM]
    prior['note_license_status'] = 'unverified'
    prior['ai_status'] = {'status': 'not_used', 'reason': 'T1 does not generate summaries'}
    prior['coverage'] = {'companies': len(companies), 'call_items': rows,
                         'published_summary_links': linked, 'unlinked_call_items': rows-linked}
    prior['companies'] = companies
    return prior


def build(dest):
    """Publish metadata and links to summaries already published by the upstream GitHub provider.

    T1 does not generate, rewrite, download, or republish third-party summary text.
    Repositories without an explicit content licence are linked at a pinned revision.
    """
    today=dt.datetime.now(IST).date()
    try:
        rev,companies=get_catalog(today)
    except Exception as e:
        print('Published concall catalogue unavailable',type(e).__name__)
        prior=previous()
        if not prior:return
        prior=external_only_snapshot(prior)
        prior['retained']=True
        write_json_atomic(dest,prior)
        return
    prior=previous()
    if len(companies)<len(prior.get('companies',{}))*.75:
        prior['retained']=True
        prior['summary_mode']='external_published_only'
        prior['ai_status']={'status':'not_used','reason':'T1 does not generate summaries'}
        for items in (prior.get('companies') or {}).values():
            if isinstance(items,list):
                for item in items:
                    item.pop('report',None)
                    item.pop('retry',None)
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
        'summary_providers':[UPSTREAM],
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
