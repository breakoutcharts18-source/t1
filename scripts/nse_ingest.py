"""Private, bounded NSE MCP history adapter; never publishes prices.
Use only within provider terms. Explicit equity universe required.
"""
import argparse, datetime as dt, json, math, os, pathlib, re, tempfile, time
try:
    from nse_health import MCP, objects, parse_date
except ImportError as exc:
    raise RuntimeError(
        'Legacy NSE MCP ingestion is retired: nse_health.py v5.0 only validates published GitHub EOD archives '
        'and no longer exports MCP, objects, or parse_date.'
    ) from exc

GROUPS = [('open','o','openprice'),('high','h','highprice'),('low','l','lowprice'),('close','c','closeprice','closingprice'),('volume','v','totaltradedquantity','tottrdqty','tradedquantity')]
DATES = ('date','tradedate','tradingdate','timestamp','tradingsession','datetime','chttimestamp','fhbdate')
SYMBOLS = ('symbol','ticker','stocksymbol','tradingsymbol')

def rows(result, symbol, today):
    if result.get('isError'): raise ValueError('Upstream tool error')
    out = {}
    for obj in objects(result):
        vals = [next((obj[k] for k in g if k in obj),None) for g in GROUPS]
        if any(v is None for v in vals): continue
        explicit = next((obj[k] for k in SYMBOLS if isinstance(obj.get(k),str)),symbol)
        if explicit.upper() != symbol: continue
        day = next((d for k in DATES if (d:=parse_date(obj.get(k))) is not None),None)
        if day is None or day > today: raise ValueError('Missing or invalid session date')
        o,h,l,c,v = [float(str(x).replace(',','')) for x in vals]
        if not all(math.isfinite(x) for x in (o,h,l,c,v)) or not (0<l<=min(o,c)<=max(o,c)<=h and v>=0):
            raise ValueError('Invalid OHLCV')
        row=[day.isoformat(),o,h,l,c,v]
        if row[0] in out and out[row[0]]!=row: raise ValueError('Conflicting duplicate date')
        out[row[0]]=row
    if not out: raise ValueError('No validated dated rows')
    return [out[k] for k in sorted(out)]

def connect():
    client=MCP({'steps':[]})
    result=client.rpc('initialize',{'protocolVersion':client.version,'capabilities':{},'clientInfo':{'name':'breakouts-private','version':'1.0'}})
    client.version=result.get('protocolVersion')
    if client.version not in ('2024-11-05','2025-03-26','2025-06-18','2025-11-25'): raise ValueError('Unsupported protocol')
    client.rpc('notifications/initialized',{},notify=True)
    cursor=None
    for _ in range(5):
        listing=client.rpc('tools/list',{'cursor':cursor} if cursor else {})
        for tool in listing.get('tools',[]):
            if tool.get('name')!='get_stock_history': continue
            schema=tool['inputSchema']; p=schema['properties']
            expected={'symbol':'string','months':'integer','endDate':'string'}
            if any(p.get(k,{}).get('type')!=v for k,v in expected.items()) or set(schema.get('required',[]))-set(expected): raise ValueError('History schema changed')
            return client, p['months']
        cursor=listing.get('nextCursor')
        if not cursor: break
    raise ValueError('History tool not available')

def atomic(path,payload):
    path.parent.mkdir(parents=True,exist_ok=True)
    fd,tmp=tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd,'w',encoding='utf8') as f: json.dump(payload,f,separators=(',',':'))
        os.replace(tmp,path)
    finally:
        if os.path.exists(tmp): os.unlink(tmp)

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--symbols',required=True,type=pathlib.Path,help='One verified equity symbol per line')
    ap.add_argument('--output',required=True,type=pathlib.Path,help='Private canonical JSON, outside public site/repository')
    ap.add_argument('--months',type=int,default=24)
    ap.add_argument('--max-requests',type=int,default=3,help='Explicit bounded request budget; follow provider limits')
    ap.add_argument('--delay',type=float,default=2)
    ap.add_argument('--allow-private-use',action='store_true')
    args=ap.parse_args()
    if not args.allow_private_use: ap.error('Confirm permitted private use first')
    if not 1<=args.max_requests<=100 or not 1<=args.months<=24 or args.delay<2: ap.error('Invalid request bounds')
    symbols=list(dict.fromkeys(s.strip().upper() for s in args.symbols.read_text().splitlines() if s.strip()))
    if not symbols or any(not re.fullmatch(r'[A-Z0-9&_.-]{1,40}',s) or s in ('.','..','__PROTO__','CONSTRUCTOR','PROTOTYPE') for s in symbols): ap.error('Invalid equity universe')
    today=dt.datetime.now(dt.timezone(dt.timedelta(hours=5,minutes=30))).date()
    payload={'format':'breakouts-eod-v1','source':'NSE official EOD MCP','adjusted':False,'data':{}}
    if args.output.exists():
        previous=json.loads(args.output.read_text())
        if any(previous.get(k)!=payload[k] for k in ('format','source','adjusted')): raise ValueError('Incompatible cache')
        payload['data']=previous['data']
    client,months_schema=connect()
    if not months_schema.get('minimum',1)<=args.months<=months_schema.get('maximum',24): raise ValueError('Requested history outside live schema')
    data=payload['data']
    # Missing histories first, then oldest sessions. Successful requests checkpoint atomically.
    pending=sorted(symbols,key=lambda s:(bool(data.get(s)),(data.get(s) or [['']])[-1][0],s))
    count=0
    for symbol in pending:
        if count>=args.max_requests: break
        old=data.get(symbol,[])
        if old and old[-1][0]==today.isoformat(): continue
        count+=1
        result=client.rpc('tools/call',{'name':'get_stock_history','arguments':{'symbol':symbol,'months':args.months if len(old)<274 else 1,'endDate':'today'}})
        new=rows(result,symbol,today)
        if old and new[-1][0]<old[-1][0]: raise ValueError('Older history refused')
        merged={r[0]:r for r in old}; merged.update({r[0]:r for r in new})
        data[symbol]=[merged[k] for k in sorted(merged)][-730:]
        atomic(args.output,payload)
        time.sleep(args.delay)
    print('Private checkpoint: %d requested, %d cached of %d configured equities' % (count,sum(bool(data.get(s)) for s in symbols),len(symbols)))

if __name__=='__main__': main()
