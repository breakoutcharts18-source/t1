"""Incremental public concall index for GitHub Pages. Only metadata and brief
page references go to Pages. No source PDFs, broker records or API tokens.
"""
import datetime as dt
import hashlib
import json
from pathlib import Path
import re
import urllib.parse
import urllib.request
from call_reader import period_end
from research import IST,NoRedirect

ORIGIN='https://breakoutcharts18-source.github.io/t1/data/'
UPSTREAM='prasoonvj-del/concalls'
RAW='https://raw.githubusercontent.com/'+UPSTREAM+'/'
BSE='https://www.bseindia.com/xml-data/corpfiling/'
VER=3
UA='BreakoutChartsResearch/1.0 (+https://breakoutcharts18-source.github.io/terminal/)'
opener=urllib.request.build_opener(NoRedirect())

def get(url,limit=9_000_000,timeout=8):
    request=urllib.request.Request(url,headers={'User-Agent':UA})
    with opener.open(request,timeout=timeout) as response:
        data=response.read(limit+1)
    if len(data)>limit:raise ValueError('Oversize response')
    return data

def build_index(directory,library,today,upstream_rev=''):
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
        row={'date':day.isoformat(),'period':period,'file':fn,'bucket':'Live' if 'AttachLive' in pdf else 'His','code':code,
             'pdf':pdf,'company':x.get('company') or directory.get(code,{}).get('n') or sym}
        if path:
            row['note']=path
            if re.fullmatch(r'[0-9a-f]{40}',upstream_rev):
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
        if data.get('schema') in (1,2) and isinstance(data.get('companies'),dict):return data
    except Exception as e:print('Previous call index',type(e).__name__)
    return {}

def write_json_atomic(dest,data):
    dest.parent.mkdir(parents=True,exist_ok=True)
    temporary=dest.with_suffix(dest.suffix+'.tmp')
    temporary.write_text(json.dumps(data,ensure_ascii=False,separators=(',',':')),encoding='utf8')
    temporary.replace(dest)

def external_only_snapshot(prior):
    """Keep published provider links only; remove any legacy T1-generated report payloads."""
    prior = dict(prior or {})
    rev = prior.get('rev') or ''
    companies = prior.get('companies') or {}
    if not isinstance(companies, dict):
        companies = {}
    rows = 0
    linked = 0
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
            valid_path = bool(path and re.fullmatch(
                r'summaries/[^/\\\\\\x00-\\\\\\x1f]{1,120}/[^/\\\\\\x00-\\\\\\x1f]{1,210}\\.md',
                path) and '..' not in path and path.endswith(' - '+period+'.md'))
            if valid_path and re.fullmatch(r'[0-9a-f]{40}', rev):
                item['note_url'] = 'https://github.com/'+UPSTREAM+'/blob/'+rev+'/'+urllib.parse.quote(path, safe='/')
                item['summary_provider'] = UPSTREAM
            if item.get('note_url'):
                linked += 1
    prior['schema'] = 2
    prior['summary_mode'] = 'external_published_only'
    prior['summary_providers'] = [UPSTREAM]
    prior['note_license_status'] = 'unverified'
    prior['ai_status'] = {'status': 'not_used', 'reason': 'T1 indexes provider-published summaries only; no AI generation'}
    prior['coverage'] = {'companies': len(companies), 'call_items': rows,
                         'published_summary_links': linked, 'unlinked_call_items': rows-linked}
    prior['companies'] = companies
    return prior


def external_only_snapshot(source):
    """Strip legacy generated reports and retain only official filing/provider links."""
    data=dict(source or {})
    rev=data.get('rev') if re.fullmatch(r'[0-9a-f]{40}',str(data.get('rev') or '')) else ''
    companies={}
    for symbol,calls in (data.get('companies') or {}).items():
        if not isinstance(calls,list):continue
        clean=[]
        for original in calls:
            if not isinstance(original,dict):continue
            item={k:v for k,v in original.items() if k not in ('report','retry','ai','generated_at')}
            path=item.get('note')
            if isinstance(path,str) and path.startswith('summaries/') and path.endswith('.md') and '..' not in path and rev:
                item['note_url']='https://github.com/'+UPSTREAM+'/blob/'+rev+'/'+urllib.parse.quote(path,safe='/')
                item['summary_provider']=UPSTREAM
            clean.append(item)
        if clean:companies[str(symbol)]=clean
    rows=[item for calls in companies.values() for item in calls]
    linked=sum(bool(item.get('note_url')) for item in rows)
    return {
        **data,'schema':2,'upstream':UPSTREAM,'summary_mode':'external_published_only',
        'summary_providers':[UPSTREAM],'note_license_status':'unverified',
        'source_url':'https://github.com/'+UPSTREAM+'/tree/data',
        'ai_status':{'status':'not_used','reason':'T1 only indexes third-party published summaries; no AI calls are made'},
        'summary_count':linked,'company_count':sum(bool(calls) for calls in companies.values()),
        'coverage':{'companies':len(companies),'call_items':len(rows),'published_summary_links':linked,'unlinked_call_items':len(rows)-linked},
        'companies':companies,
    }

def build(dest):
    today=dt.datetime.now(IST).date()
    previous_data=previous()
    try:rev,companies=get_catalog(today)
    except Exception as e:
        print('Published concall catalogue unavailable',type(e).__name__)
        if not previous_data:return
        write_json_atomic(dest,external_only_snapshot(previous_data))
        return
    if len(companies)<len(previous_data.get('companies',{}))*.75:
        write_json_atomic(dest,external_only_snapshot(previous_data))
        return
    note_count=sum(bool(item.get('note_url')) for calls in companies.values() for item in calls)
    company_count=sum(bool(calls) for calls in companies.values())
    call_count=sum(map(len,companies.values()))
    prior_count=int(previous_data.get('summary_count') or sum(bool(item.get('note') or item.get('note_url')) for calls in previous_data.get('companies',{}).values() for item in calls))
    if prior_count and note_count<prior_count*.65:
        print('Published summary coverage collapsed; retaining previous index',note_count,'vs',prior_count)
        write_json_atomic(dest,external_only_snapshot(previous_data))
        return
    print('Published concall index',company_count,'companies,',call_count,'calls,',note_count,'pre-published GitHub summaries; no local AI generation')
    data={'schema':2,'rev':rev,'upstream':UPSTREAM,'note_license_status':'unverified',
          'summary_mode':'external_published_only','summary_providers':[UPSTREAM],
          'ai_status':{'status':'not_used','reason':'T1 only indexes third-party published summaries; no AI calls are made'},
          'source_url':'https://github.com/'+UPSTREAM+'/tree/data',
          'summary_count':note_count,'company_count':company_count,
          'coverage':{'companies':company_count,'call_items':call_count,'published_summary_links':note_count,'unlinked_call_items':call_count-note_count},
          'checked':dt.datetime.now(IST).isoformat(timespec='minutes'),'companies':companies}
    write_json_atomic(dest,data)

if __name__=='__main__':
    import sys
    build(Path(sys.argv[1]))
