"""Extract short, attributed evidence from text-layer investor transcripts.
No model, no reading recommendations, no analyst questions used as targets.
"""
import re
import datetime as dt
import resource
import subprocess
import os

def limit():
    resource.setrlimit(resource.RLIMIT_CPU,(6,7))
    resource.setrlimit(resource.RLIMIT_AS,(640*1024**2,640*1024**2))
    resource.setrlimit(resource.RLIMIT_CORE,(0,0))

def read_pdf(raw):
    if not raw.startswith(b'%PDF-') or len(raw)>9_000_000:
        raise ValueError('Unexpected document')
    p=subprocess.run(['pdftotext','-f','1','-l','90','-layout','-enc','UTF-8','-','-'],
                     input=raw,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                     timeout=10,preexec_fn=limit,env={'PATH':os.defpath,'LANG':'C.UTF-8'})
    if p.returncode or not 2200<len(p.stdout)<1_800_000:
        raise ValueError('No text layer')
    return p.stdout.decode('utf8','replace')

def clean(s):
    return ' '.join(s.replace('\u2019',"'").replace('\u2013','-').replace('\u2014','-').split())

def period_end(quarter,year):
    month=[3,6,9,12,3][quarter]
    return dt.date(year-int(quarter in (1,2,3)),month,30 if month in (6,9) else 31)

def objective(sentence,filed):
    """Score only a single explicit, forward, basis-specific, dated floor/range.
    All other language stays attached to its original management context.
    """
    s=sentence.lower()
    if re.search(r'\?|~|approximately|around|aspir|roughly|maybe|might|\b(?:if|but|not|may|or|excluding|adjusted|segment|division|constant currency|export|organic|domestic|cagr|run.rate|guidance withdrawn|could)\b',s):
        return
    dates=list(re.finditer(r"\b(?:q([1-4])\s*)?fy[\s']*(?:20)?(\d\d)\b(?!\s*[-/]\s*\d)",s))
    if len(dates)!=1 or re.search(r'\b(?:h[12]|[1-9]m|half.year|quarter.on.quarter|qoq)\b',s):return
    d=dates[0];q=int(d[1] or 0);fy=2000+int(d[2])
    if not q and re.search(r'\b(?:q[1-4]|quarter|qtr)\b',s):return
    end=period_end(q,fy)
    if end.isoformat()<=filed or (end-dt.date.fromisoformat(filed)).days>750:return
    if not re.search(r'\b(?:we (?:are targeting|target|expect|guide|project|forecast|aim)|our (?:target|guidance|expectation))\b',s):return
    basis=re.findall(r'\b(consolidated|standalone)\b',s)
    if len(basis)!=1:return
    if len(re.findall(r'\b(?:revenue|sales|margin|ebitda|capex|income)\b',s))!=1:return
    metric=re.search(r'\b(?:consolidated|standalone) (revenue(?: from operations)?|sales|net (?:profit )?margin|pat margin)\b',s)
    if not metric:return
    value=r'(\d+(?:,\d{2,3})*(?:\.\d+)?)'
    matches=list(re.finditer(r'(?:(at least|minimum(?: of )?|no less than)\s*)?(?:(?:inr|rs\.?|₹)\s*)?'+value+r'(?:\s*%?\s*(?:-|to|and)\s*(?:₹\s*)?'+value+r')?\s*(%|crores?\b|cr\b)',s))
    if len(matches)!=1:return
    m=matches[0]
    if m.start()<metric.end() or m.start()-metric.end()>75:return
    if re.search(r'\d',s[:m.start()].replace(d[0],'')+s[m.end():].replace(d[0],'')):return
    if re.search(r'\b(?:up to|less than|below|over|above|increase by|plus|more than|exceed|bps|basis points|percentage points)\b',s):return
    margin='margin' in metric[1]
    if margin and (m[4]!='%' or re.search(r'grow|expand|improv|increase|decline',s)):return
    if m[4]=='%' and not margin and not re.search(r'grow(?:ing|th)?|yoy|year.on.year',s):return
    if q and not margin and m[4]=='%' and not re.search(r'\byoy\b|year.on.year|year.over.year',s):return
    if not m[3] and not m[1]:return
    if m[4]!='%' and re.search(r'grow by|increase|incremental|additional|add ',s):return
    lo=float(m[2].replace(',',''));hi=float(m[3].replace(',','')) if m[3] else None
    if not 0<lo<1e7 or (hi is not None and not lo<=hi<1e7):return
    if margin and (hi or lo)>100:return
    return {'metric':'netMargin' if margin else 'growth' if m[4]=='%' else 'revenue',
            'end':end.isoformat(),'span':'quarter' if q else 'year','basis':basis[0].title(),
            'low':lo,'high':hi}

LABEL=re.compile(r"^\s*([A-Za-z][A-Za-z.'’\- ]{1,54}?)\s*:\s*(.*)$")
def namekey(name):
    return re.sub('[^a-z]','',re.sub(r'^(mr|ms|mrs|dr|shri|prof)\.?\s+','',name.lower()))

def turns(text):
    """Attribute to the printed management roster or identified executives.
    A new named speaker, including a broker or an analyst, ends the turn.
    """
    text=text.replace('\r','')
    intro=clean(text[:14000]).lower()
    roster=re.search(r'(?:management|company participants|corporate participants|management team)\s*[:\-]?\s*(.{20,1250}?)\s*(?:moderator|analysts?:|page \d+|participants:|ladies and gentlemen)',intro)
    roster=namekey(roster[1]) if roster else ''
    verified=set()
    for m in re.finditer(r"\b(?:mr|dr|ms|mrs)\.?\s+([a-z.]+(?: [a-z.]+){1,3})\s*[,(\-:]\s*(?:our |the |group )?(?:managing director|chairman|chief |director|executive director|ceo|cfo|whole.time)",intro):
        verified.add(namekey(m[1]))
    current=None
    for page,body in enumerate(text.split('\f'),1):
        for line in body.splitlines():
            if not line.strip() or len(line)>1200:continue
            t=clean(line)
            if re.fullmatch(r'(?i)(page *)?\d+ *(?:of|/) *\d+|(?:\w+ ){1,9}(?:ltd\.?|limited)|[A-Za-z]+ \d{1,2},? 20\d\d|\d+',t):continue
            found=LABEL.match(t)
            if found:
                if current:yield current
                name,t=found.groups()
                k=namekey(name)
                multi=len(re.findall('[A-Za-z]{2,}',re.sub(r'(?i)^(?:mr|mrs|dr|ms)\.?\s*','',name)))>=2
                ok=multi and len(k)>5 and (k in roster or k in verified)
                current=[page,clean(name),[]] if ok and k not in ('moderator','operator','analyst','management','participant') else None
            if current and t:
                current[2].append((page,t))
    if current:yield current

TOPICS={
 'risks':r'\b(?:headwinds?|disruptions?|shortages?|tariffs?|delays?|delayed|volatility|geopolitical|pricing pressure|pressure on|regulatory challenges?|risks?|uncertaint\w*|input cost\w*|supply constraints?)\b',
 'capacity':r'\b(?:expansion|capex|capacity|commission\w*|new plant|commerciali[sz]\w*|capital expenditure|capital investment|new facilit\w*|greenfield|brownfield)\b',
 'margins':r'\b(?:margins?|profitability|ebitda)\b',
 'revenue':r'\b(?:revenues?|sales|top.line|turnover)\b',
 'guidance':r'\b(?:guidance|outlook|order book|pipeline|growth|target\w*|expect\w*|aim\w*)\b'
}
FORWARD=r"\b(?:expect\w*|guidance|guide|outlook|plan\w*|anticipat\w*|target\w*|aim\w*|intend\w*|will|going forward|on track|projected|we see|we believe|looking at|confident|hope|forecast|next (?:year|quarter)|likely)\b"
def interpret(text,filed):
    best={};goals=[];guidance=[];seen=set();guidance_seen=set()
    for page,who,parts in turns(text):
        # Map each sentence to the physical PDF page where it begins.
        offsets=[];pos=0
        for pg,line in parts:
            offsets.append((pos,pg));pos+=len(line)+1
        body=' '.join(t for _,t in parts)
        body=re.sub(r'\b(?:Rs|INR|Mr|Mrs|Ms|Dr|Cr)\.(?=\s+[\dA-Z])',lambda m:m[0][:-1]+' ',body)
        idx=0
        for m in re.finditer(r'[^.!?\n](?:(?:\d\.\d)|(?:\.(?!\s))|[^.!?])*(?:[.!?]|$)',body):
            while idx+1<len(offsets) and offsets[idx+1][0]<=m.start()+1:idx+=1
            line=clean(m[0]);s=line.lower()
            if len(line)<38 or len(line)>420 or '?' in line or re.search(r'\b(?:thank you|i would like to ask|my question|next question|please go ahead|forward.looking statement|safe harbor|can you|could you|you mentioned|page \d+ of)\b',s):continue
            if not line.endswith(('.','!')) or re.search(r'\b(?:how (?:much|confident|do|are|can)|what (?:is|are|about|would)|do you|would you|is there|are you|your (?:guidance|outlook|expectation|margin|revenue)|will you|could we|would like to understand|your views|sales team|sales force)\b',s):continue
            if re.match(r'^(?:historically|looking at (?:revenue|sales|the) (?:composition|performance|mix))',s):continue
            fwd=bool(re.search(FORWARD,s))
            goal=objective(line,filed) if fwd else None
            if goal and str(goal) not in seen:
                seen.add(str(goal));goals.append(dict(goal,page=offsets[idx][1],speaker=who))
            matches=[k for k,r in TOPICS.items() if re.search(r,s)]
            if not matches:continue
            category=matches[0]
            # Keep attributable forward-looking management commentary even when
            # it is not precise enough to qualify as a numeric comparable target.
            # This prevents valid outlook, execution and risk guidance vanishing
            # merely because it lacks a dated basis-specific number.
            if fwd and category in ('guidance','capacity','revenue','margins','risks'):
                key=(who,line)
                if key not in guidance_seen:
                    guidance_seen.add(key)
                    guidance.append({'topic':category,'speaker':who,'page':offsets[idx][1],'text':line})
            if category in ('revenue','margins','guidance') and not fwd:continue
            if category=='guidance' and not re.search(r'growth|guidance|demand|order book|pipeline|volume|target',s):continue
            if category=='capacity' and not (fwd or re.search(r'\d|commerciali|commission|expan|construction',s)):continue
            rank=10*bool(goal)+4*fwd+3*bool(re.search(r'\d|double.digit',s))+2*bool(re.search(r'\b(?:fy|quarter|year|month)',s))+int(len(line)<235)
            rank+=4*bool(re.search(r'\b(?:we (?:expect|aim|target|anticipate|plan)|our (?:guidance|target|aim)|guidance for|double.digit)\b',s))
            if category in best and rank<=best[category][0]:continue
            best[category]=(rank,{'topic':category,'speaker':who,'page':offsets[idx][1],'text':line})
    return {'evidence':[v[1] for v in best.values()],'goals':goals[:5],'guidance':guidance[:12]}
