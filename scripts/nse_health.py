"""Limited official MCP connectivity diagnostic. Publishes no NSE market data."""
import datetime as dt
import csv
import hashlib
import json
import pathlib
import sys
import subprocess
import time
import urllib.error
import urllib.request

ENDPOINT = 'https://mcp.nseindia.in/bhavcopy/cm/mcp'

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

class MCP:
    def __init__(self, report):
        self.report = report
        self.sid = None
        self.version = '2025-03-26'
        self.seq = 0
        self.opener = urllib.request.build_opener(NoRedirect())

    def rpc(self, method, params, notify=False):
        self.seq += 1
        rid = self.seq
        payload = dict(jsonrpc='2.0', method=method, params=params)
        if not notify:
            payload['id'] = rid
        headers = {'Content-Type':'application/json','Accept':'application/json, text/event-stream'}
        if method != 'initialize':
            headers['MCP-Protocol-Version'] = self.version
            if self.sid:
                headers['Mcp-Session-Id'] = self.sid
        req = urllib.request.Request(ENDPOINT, json.dumps(payload).encode(), headers, method='POST')
        step = {'method':method, 'ok':False}
        self.report['steps'].append(step)
        start = time.monotonic()
        try:
            with self.opener.open(req, timeout=15) as r:
                step['http'] = r.status
                if method == 'initialize':
                    self.sid = r.headers.get('Mcp-Session-Id')
                if notify:
                    if r.status not in (200,202,204):
                        raise ValueError('Unexpected notification response')
                    step['ok'] = True
                    return None
                if 'text/event-stream' in r.headers.get('Content-Type','').lower():
                    frame, size, obj = [], 0, None
                    for raw in r:
                        size += len(raw)
                        if size > 2_000_000 or time.monotonic()-start > 25:
                            raise ValueError('Response exceeded diagnostic bounds')
                        line = raw.decode('utf-8').rstrip('\r\n')
                        if not line:
                            if frame:
                                try:
                                    item = json.loads('\n'.join(frame))
                                except ValueError:
                                    item = None
                                if isinstance(item,dict) and item.get('id') == rid:
                                    obj = item
                                    break
                            frame = []
                        elif line.startswith('data:'):
                            frame.append(line[5:].lstrip(' '))
                    if obj is None:
                        raise ValueError('No matching SSE response')
                else:
                    raw = r.read(2_000_001)
                    if len(raw) > 2_000_000:
                        raise ValueError('Response exceeded diagnostic bounds')
                    obj = json.loads(raw)
                if not isinstance(obj,dict) or obj.get('id') != rid or obj.get('jsonrpc') != '2.0':
                    raise ValueError('Invalid JSON-RPC response')
                if obj.get('error') is not None:
                    step['rpc_error_code'] = obj['error'].get('code') if isinstance(obj['error'],dict) else None
                    raise ValueError('Server returned JSON-RPC error')
                if not isinstance(obj.get('result'),dict):
                    raise ValueError('Missing result object')
                step['ok'] = True
                return obj['result']
        except urllib.error.HTTPError as e:
            step['http'] = e.code
            raise ValueError('HTTP '+str(e.code)) from None
        finally:
            step['ms'] = round((time.monotonic()-start)*1000)


def run(client_factory=MCP):
    report = {'schema':1,'diagnostic_version':'4.0','source':'NSE official EOD MCP','checked_at':dt.datetime.now(dt.timezone.utc).isoformat(),
              'status':'failed','steps':[],'sample':'not_run','market_data_published':False}
    try:
        c = client_factory(report)
        init = c.rpc('initialize',{'protocolVersion':c.version,'capabilities':{},'clientInfo':{'name':'breakouts-health','version':'1.0'}})
        c.version = init.get('protocolVersion')
        if c.version not in ('2024-11-05','2025-03-26','2025-06-18','2025-11-25'):
            raise ValueError('Unsupported negotiated protocol version')
        c.rpc('notifications/initialized',{},notify=True)
        tools = []
        cursor = None
        for _ in range(5):
            result = c.rpc('tools/list',{'cursor':cursor} if cursor else {})
            if not isinstance(result.get('tools'),list):
                raise ValueError('Invalid tool list')
            tools.extend(result['tools'])
            cursor = result.get('nextCursor')
            if not cursor:
                break
        report['tool_count'] = len(tools)
        report['tool_names'] = [t['name'] for t in tools if isinstance(t,dict) and isinstance(t.get('name'),str)][:100]
        report['status'] = 'connected' if tools else 'failed'
        report['sample'] = 'not_run_schema_unknown'
        tool = next((t for t in tools if isinstance(t,dict) and t.get('name')=='get_stock_history'),None)
        if tool:
            schema = tool.get('inputSchema',{})
            # Only publish input metadata, not market results or session identifiers.
            def shape(node, depth=0):
                if not isinstance(node,dict) or depth>6:
                    return {}
                out = {k:node[k] for k in ('type','format','pattern','required','description','enum','minItems','maxItems') if k in node}
                if isinstance(node.get('properties'),dict):
                    out['properties'] = {k:shape(v,depth+1) for k,v in node['properties'].items()}
                if isinstance(node.get('items'),dict):
                    out['items'] = shape(node['items'],depth+1)
                for key in ('anyOf','oneOf','allOf'):
                    if isinstance(node.get(key),list):
                        out[key] = [shape(v,depth+1) for v in node[key]]
                if '$ref' in node: out['$ref'] = node['$ref']
                if isinstance(node.get('$defs'),dict):
                    out['$defs'] = {k:shape(v,depth+1) for k,v in node['$defs'].items()}
                return out
            report['history_input_schema'] = shape(schema)
            props = schema.get('properties',{})
            required = schema.get('required',[])
            # Exact live-discovered schema: one symbol, one month, latest data.
            args = {'symbol':'RELIANCE','months':1,'endDate':'today'}
            expected_types = {'symbol':'string','months':'integer','endDate':'string'}
            report['sample_unmapped_required'] = [k for k in required if k not in args]
            compatible = all(isinstance(props.get(k),dict) and props[k].get('type') == typ
                             for k,typ in expected_types.items())
            if compatible and not report['sample_unmapped_required']:
                report['sample_request'] = args
                try:
                    sample = c.rpc('tools/call',{'name':'get_stock_history','arguments':args})
                    report['sample'] = 'tool_error' if sample.get('isError') else ('response_received' if sample.get('content') or sample.get('structuredContent') else 'empty_response')
                    # Report shape only. Never publish market prices or upstream text.
                    report['sample_validation'] = inspect_sample(sample) if report['sample']=='response_received' else 'not_validated'
                    if report['sample']=='response_received':
                        report['history_quality'] = quality(sample)
                except Exception as e:
                    report['sample'] = 'request_failed'
                    report['sample_error'] = safe_error(e)
        if not tool:
            report['sample'] = 'not_run_history_tool_missing'
        bulk_test(c, tools, report)
        if not tools:
            report['error'] = 'Server returned no tools'
    except Exception as e:
        report['error'] = safe_error(e)
    return report


def inspect_sample(sample):
    # Recognise typical JSON OHLCV row objects without disclosing their values.
    # Unknown response formats are explicitly unverified, never false passes.
    import math
    nodes = [sample.get('structuredContent'), sample.get('content')]
    aliases = [('open','o','openprice'),('high','h','highprice'),('low','l','lowprice'),('close','c','closeprice','closingprice'),('volume','v','totaltradedquantity','tottrdqty','tradedquantity')]
    rows = []
    visited = 0
    while nodes and visited < 10000:
        obj = nodes.pop(); visited += 1
        if isinstance(obj,dict):
            norm = {''.join(ch for ch in k.lower() if ch.isalnum()):v for k,v in obj.items() if isinstance(k,str)}
            vals = [next((norm[k] for k in group if k in norm),None) for group in aliases]
            if all(v is not None for v in vals):
                try:
                    o,h,l,c,v = (float(str(x).replace(',','')) for x in vals)
                    if all(math.isfinite(x) for x in (o,h,l,c,v)) and min(o,h,l,c)>0 and l<=min(o,c)<=max(o,c)<=h and v>=0:
                        rows.append(1)
                except (ValueError,TypeError,OverflowError):
                    pass
            nodes.extend(obj.values())
        elif isinstance(obj,list):
            nodes.extend(obj)
        elif isinstance(obj,str) and len(obj)<2_000_000 and obj.lstrip().startswith(('{','[')):
            try:
                nodes.append(json.loads(obj))
            except (ValueError,RecursionError):
                pass
    return 'ohlcv_row_detected' if rows else 'response_received_format_unverified'



def objects(result):
    nodes = [result.get('structuredContent'), result.get('content')]
    for _ in range(10000):
        if not nodes: break
        obj = nodes.pop()
        if isinstance(obj, dict):
            yield {''.join(c for c in k.lower() if c.isalnum()):v for k,v in obj.items() if isinstance(k,str)}
            nodes.extend(obj.values())
        elif isinstance(obj,list):
            nodes.extend(obj)
        elif isinstance(obj,str) and len(obj)<2_000_000 and obj.lstrip().startswith(('{','[')):
            try: nodes.append(json.loads(obj))
            except (ValueError,RecursionError): pass


def parse_date(value):
    if not isinstance(value,str): return None
    value=value.strip()
    for fmt in ('%Y-%m-%d','%d-%m-%Y','%d-%b-%Y','%d %b %Y','%d-%b-%y','%Y%m%d'):
        try: return dt.datetime.strptime(value,fmt).date()
        except ValueError: pass
    try: return dt.datetime.fromisoformat(value.replace('Z','+00:00')).date()
    except ValueError: return None


def quality(result):
    import math
    groups = [('open','o','openprice'),('high','h','highprice'),('low','l','lowprice'),('close','c','closeprice','closingprice'),('volume','v','totaltradedquantity','tottrdqty','tradedquantity')]
    valid=invalid=0; dates=set(); keys=set()
    for obj in objects(result):
        vals=[next((obj[k] for k in g if k in obj),None) for g in groups]
        if any(v is None for v in vals): continue
        try:
            o,h,l,c,v=(float(str(x).replace(',','')) for x in vals)
            ok=all(math.isfinite(x) for x in (o,h,l,c,v)) and min(o,h,l,c)>0 and l<=min(o,c)<=max(o,c)<=h and v>=0
        except (TypeError,ValueError,OverflowError): ok=False
        if not ok: invalid+=1; continue
        valid+=1
        for k in ('date','tradedate','tradingdate','timestamp','tradingsession','datetime','chttimestamp','fhbdate'):
            d=parse_date(obj.get(k))
            if d is not None: dates.add(d); keys.add(k); break
    today=dt.datetime.now(dt.timezone(dt.timedelta(hours=5,minutes=30))).date()
    # Weekday benchmark only; holidays and special sessions require exchange calendar verification.
    expected=today-dt.timedelta(days=1)
    while expected.weekday()>=5: expected-=dt.timedelta(days=1)
    latest=max(dates) if dates else None
    return {'valid_row_objects':valid,'invalid_row_objects':invalid,'distinct_parseable_dates':len(dates),
            'latest_session_detected':latest.isoformat() if latest else None,
            'date_keys':sorted(keys),'previous_weekday_reference':expected.isoformat(),
            'calendar_days_since_latest':(today-latest).days if latest else None,
            'freshness_status':('date_unverified' if not latest else 'future_date' if latest>today else 'at_or_after_previous_weekday' if latest>=expected else 'older_than_previous_weekday_verify_calendar'),
            'calendar_verified':False}


def bulk_test(c, tools, report):
    # Exactly one small read-only request, and only when the live schema is explicit.
    tool=next((t for t in tools if isinstance(t,dict) and t.get('name')=='get_bulk_quote'),None)
    report['bulk_sample']='not_run_tool_missing'
    if not tool: return
    schema=tool.get('inputSchema',{}); props=schema.get('properties',{}); required=schema.get('required',[])
    report['bulk_input_schema']={ 'required':required, 'properties':{k:{a:v[a] for a in ('type','description','items','minItems','maxItems') if a in v} for k,v in props.items() if isinstance(v,dict)}}
    symbols=['RELIANCE','TCS','INFY']; args={}
    for k,v in props.items():
        if not isinstance(v,dict) or k.lower().replace('_','') not in ('symbols','tickers','stocksymbols','symbollist','symbol'):
            continue
        if v.get('type')=='array' and v.get('items',{}).get('type')=='string' and v.get('minItems',0)<=3<=v.get('maxItems',3):
            args[k]=symbols; break
        if v.get('type')=='string' and 'comma' in str(v.get('description','')).lower():
            args[k]=','.join(symbols); break
    if not args or any(k not in args for k in required):
        report['bulk_sample']='not_run_schema_unknown'; return
    report['bulk_sample_request']=args
    try:
        response=c.rpc('tools/call',{'name':'get_bulk_quote','arguments':args})
        if response.get('isError'):
            report['bulk_sample']='tool_error'; return
        report['bulk_sample']='response_received' if response.get('content') or response.get('structuredContent') else 'empty_response'
        matched=set(); rows=set(); comparison={}
        for obj in objects(response):
            symbol=next((obj[k] for k in ('symbol','ticker','stocksymbol','tradingsymbol') if isinstance(obj.get(k),str)),None)
            if symbol and symbol.upper() in symbols:
                matched.add(symbol.upper())
                if all(any(k in obj for k in g) for g in [('open','o','openprice'),('high','h','highprice'),('low','l','lowprice'),('close','c','closeprice','closingprice'),('volume','v','totaltradedquantity','tottrdqty','tradedquantity')]): rows.add(symbol.upper())
                close=next((obj[k] for k in ('close','c','closeprice','closingprice') if k in obj),None)
                if close is not None:
                    try:
                        comparison[symbol.upper()]=round(100*float(str(close).replace(',','')))
                    except (ValueError,TypeError,OverflowError):
                        pass
        info=quality(response)
        if len(comparison)==len(symbols) and info['distinct_parseable_dates']==1 and info['invalid_row_objects']==0:
            joined='|'.join(s+'='+str(comparison[s]) for s in sorted(symbols))
            report['sample_check']={'session':info['latest_session_detected'],'symbols':sorted(symbols),
                                    'digest':hashlib.sha256(joined.encode()).hexdigest()}
        report['bulk_validation']={'requested_symbols':len(symbols),'explicit_symbol_matches':len(matched),'symbols_with_ohlcv_fields':len(rows),'quality':info}
    except Exception as e:
        report['bulk_sample']='request_failed'; report['bulk_sample_error']=safe_error(e)


def safe_error(e):
    # Never leak arbitrary upstream content, session IDs or request headers into public report.
    if isinstance(e,urllib.error.URLError):
        return 'Network/DNS/TLS connection failed'
    if isinstance(e,TimeoutError):
        return 'Network timeout'
    if isinstance(e,ValueError) and str(e).startswith('HTTP ') and str(e)[5:].isdigit():
        return str(e)
    return type(e).__name__ + ': diagnostic request or response validation failed'

def daily_health():
    """Check the same public snapshot contract as Sync, discarding all market rows."""
    info = {'provider': 'TejHQ', 'status': 'unchecked'}
    try:
        day = subprocess.check_output(
            ['node', '-p', "require('./scripts/swing_engine.js').expected()"],
            text=True, timeout=4).strip()
        info['session'] = day
        origin = 'https://breakoutcharts18-source.github.io'
        request = urllib.request.Request('https://api.tejhq.dev/v1/snapshot/nse?date='+day,
                                         headers={'Origin': origin, 'Accept': 'application/json'})
        start = time.monotonic()
        with urllib.request.build_opener(NoRedirect()).open(request, timeout=12) as response:
            info['cors'] = response.headers.get('Access-Control-Allow-Origin') in ('*', origin)
            doc = json.loads(response.read(8_000_000))
        rows = doc.get('data', []) if isinstance(doc, dict) else doc
        if isinstance(rows, dict):
            rows = rows.get('rows', [])
        eq = [x for x in rows if isinstance(x, dict) and x.get('series') == 'EQ']
        fields = ['symbol','open','high','low','close','volume','prev_close']
        info['absent_fields'] = [k for k in fields if eq and k not in eq[0]]
        info['ms'] = round((time.monotonic()-start)*1000)
        info['status'] = 'no_rows' if not eq else 'incomplete' if len(eq) < 1000 or info['absent_fields'] else 'available'
    except urllib.error.HTTPError as error:
        info['status'] = 'HTTP '+str(error.code)
    except Exception as error:
        info['status'] = safe_error(error)
    return info


def archive_hashes():
    """Independent fingerprints of recent EQ sessions. Publish no symbols or prices."""
    result = {}
    days = json.loads(subprocess.check_output([
        'node','-e',
        "const s=require('./scripts/swing_engine.js'),d=new Date(s.expected()),a=[];"
        "while(a.length<5){let k=d.toISOString().slice(0,10);if(s.session(k))a.push(k);d.setUTCDate(d.getUTCDate()-1)}"
        "console.log(JSON.stringify(a))"],text=True,timeout=5))
    sources=['nsearchives.nseindia.com','archives.nseindia.com']
    for day in days:
        date=dt.date.fromisoformat(day)
        for host in sources[:]:
            try:
                uri='https://'+host+'/products/content/sec_bhavdata_full_'+date.strftime('%d%m%Y')+'.csv'
                req=urllib.request.Request(uri,headers={'Accept':'text/csv'})
                with urllib.request.build_opener(NoRedirect()).open(req,timeout=8) as res:
                    raw=res.read(4_000_001)
                if len(raw)>4_000_000:
                    raise ValueError('Oversized session')
                rows=csv.reader(raw.decode('utf-8-sig').splitlines(),skipinitialspace=True)
                header=[c.strip() for c in next(rows)]
                if header[:3]!=['SYMBOL','SERIES','DATE1']:
                    raise ValueError('Unexpected session header')
                entries=[]
                for r in rows:
                    if len(r)<11 or r[1].strip()!='EQ':
                        continue
                    if r[2].strip().upper()!=date.strftime('%d-%b-%Y').upper():
                        raise ValueError('Session mismatch')
                    entries.append('|'.join(r[i].strip() for i in (0,3,4,5,6,8,10)))
                if len(entries)<1000:
                    raise ValueError('Incomplete coverage')
                result[day]=hashlib.sha256(('\n'.join(sorted(entries))).encode()).hexdigest()
                sources.remove(host)
                sources.insert(0,host)
                break
            except Exception as exc:
                print('Archive check',day,host,safe_error(exc))
        time.sleep(0.5)
    print('Validated NSE session fingerprints',len(result),'of',len(days))
    return result

if __name__ == '__main__':
    dest = pathlib.Path(sys.argv[1] if len(sys.argv)>1 else 'nse-health.json')
    report = run()
    report['daily_feed'] = daily_health()
    print('Personal snapshot check', json.dumps(report['daily_feed']))
    try:
        report['eq_digests'] = archive_hashes()
    except Exception as exc:
        print('Archive fingerprints unavailable',safe_error(exc))
    dest.parent.mkdir(parents=True,exist_ok=True)
    dest.write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
    print(json.dumps(report,indent=2))
    if dest.parent.name=='_site':
        # Validate the same public research inputs used by the browser.
        try:
            from research import build
            build(dest.parent/'data'/'research-health.json')
        except Exception as exc:
            print('Research check unavailable',type(exc).__name__)
