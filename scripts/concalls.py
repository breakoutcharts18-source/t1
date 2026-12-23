"""Incremental public concall index for GitHub Pages. Only metadata and brief
page references go to Pages. No source PDFs, broker records or API tokens.
"""
import datetime as dt
import hashlib
import json
from pathlib import Path
import re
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
        row={'date':day.isoformat(),'period':period,'file':fn,'bucket':'Live' if 'AttachLive' in pdf else 'His','code':code,
             'pdf':pdf,'company':x.get('company') or directory.get(code,{}).get('n') or sym}
        if path:
            row['note']=path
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
    items=build_index(directory,json.loads(get(root+'library.json',18_000_000,20)),today)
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
    note_count=sum('note' in item for calls in companies.values() for item in calls)
    company_count=sum(bool(calls) for calls in companies.values())
    prior_count=int(previous_data.get('summary_count') or sum('note' in item for calls in previous_data.get('companies',{}).values() for item in calls))
    if prior_count and note_count<prior_count*.65:
        print('Published summary coverage collapsed; retaining previous index',note_count,'vs',prior_count)
        previous_data['retained']=True
        write_json_atomic(dest,previous_data)
        return
    print('Published concall index',company_count,'companies,',sum(map(len,companies.values())),'calls,',note_count,'pre-published GitHub summaries; no local AI generation')
    data={'schema':2,'rev':rev,'upstream':UPSTREAM,'note_license_status':'unverified',
          'source_url':'https://github.com/'+UPSTREAM+'/tree/data',
          'summary_count':note_count,'company_count':company_count,
          'checked':dt.datetime.now(IST).isoformat(timespec='minutes'),'companies':companies}
    write_json_atomic(dest,data)

if __name__=='__main__':
    import sys
    build(Path(sys.argv[1]))
