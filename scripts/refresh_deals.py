#!/usr/bin/env python3
"""Fetch and validate rolling one-year NSE official bulk/block CSV disclosures."""
from __future__ import annotations
import csv,datetime as dt,http.cookiejar,io,json,re,sys,urllib.parse,urllib.request
from pathlib import Path
BASE="https://www.nseindia.com"; API=BASE+"/api/historicalOR/bulk-block-short-deals"
UA="Mozilla/5.0 (compatible; T1InstitutionalResearch/1.0)"
SOURCE="https://www.nseindia.com/report-detail/display-bulk-and-block-deals"
BSE_SOURCE="https://www.bseindia.com/markets/equity/EQReports/BulknBlockDeals.aspx"
BSE_API="https://api.bseindia.com/BseIndiaAPI/api/BulkDealData_ng/w"
NSE_HOSTS={"www.nseindia.com","nseindia.com"}
BSE_HOSTS={"api.bseindia.com","www.bseindia.com"}


IST=dt.timezone(dt.timedelta(hours=5,minutes=30))
def _today_ist():
 return dt.datetime.now(IST).date()
def _allowed_response_url(url, hosts):
 try:
  p=urllib.parse.urlparse(url)
  return p.scheme=="https" and p.hostname in hosts and not p.username and not p.password and not p.port and not p.fragment
 except (TypeError,ValueError):
  return False
def _redirect_handler(hosts):
 class _HostRedirect(urllib.request.HTTPRedirectHandler):
  def redirect_request(self,req,fp,code,msg,headers,newurl):
   target=urllib.parse.urljoin(req.full_url,newurl)
   if not _allowed_response_url(target,hosts):
    raise ValueError("Deal response redirected outside approved hosts")
   return super().redirect_request(req,fp,code,msg,headers,target)
 return _HostRedirect()
def _dedupe_deals(rows):
 unique={}
 for r in rows:
  key=tuple(r[k] for k in ("date","symbol","investor","side","exchange","dealType","quantity","price"));unique[key]=r
 return sorted(unique.values(),key=lambda r:(r["date"],r["symbol"],r["investor"]))
def _date(raw):
 value=str(raw or "").strip()
 if re.match(r"^20\d{2}-\d{2}-\d{2}T",value):
  try:return dt.date.fromisoformat(value[:10]).isoformat()
  except ValueError:return ""
 for fmt in ("%d-%b-%Y","%d-%B-%Y","%d-%m-%Y","%d/%m/%Y","%Y-%m-%d","%Y%m%d"):
  try:return dt.datetime.strptime(value,fmt).date().isoformat()
  except ValueError:pass
 return ""
def _num(raw):
 try:
  x=float(str(raw or "").replace(",","").replace("₹","").strip());return x if 0<x<1e15 else None
 except ValueError:return None
def parse_csv(text,exchange,kind,floor,ceiling):
 sample=text.lstrip("\ufeff\r\n ")
 if not sample or sample.lower().startswith(("<!doctype","<html")):raise ValueError("Not an NSE CSV response")
 rd=csv.DictReader(io.StringIO(sample))
 if not rd.fieldnames:raise ValueError("CSV header missing")
 names={re.sub(r"[^a-z0-9]+","",x.lower().strip()):x for x in rd.fieldnames}
 def col(*opts):
  for opt in opts:
   key=re.sub(r"[^a-z0-9]+","",opt.lower())
   if key in names:return names[key]
  return None
 dc=col("Date","Trade Date");sc=col("Symbol","Scrip Code");nc=col("Security Name","Company Name","Scrip Name")
 ic=col("Client Name","Client");bc=col("Buy / Sell","Buy/Sell","Transaction Type")
 qc=col("Quantity Traded","Quantity","Qty");pc=col("Trade Price / Wght. Avg. Price","Trade Price","Weighted Average Price","Price")
 if not all((dc,sc,ic,bc,qc,pc)):raise ValueError("Unexpected NSE CSV headers: "+str(rd.fieldnames))
 out=[]
 for r in rd:
  date=_date(r.get(dc));symbol=str(r.get(sc) or "").strip().upper();client=str(r.get(ic) or "").strip()
  side=str(r.get(bc) or "").strip().lower();side="buy" if side in ("buy","b") else "sell" if side in ("sell","s") else ""
  qty,price=_num(r.get(qc)),_num(r.get(pc))
  if not date or not floor<=date<=ceiling or not re.fullmatch(r"[A-Z0-9][A-Z0-9&_.-]{0,39}",symbol) or not client or not side or not qty or not price:continue
  out.append({"date":date,"symbol":symbol,"name":str(r.get(nc) or symbol).strip(),"investor":client,
   "classification":"Unclassified disclosed client","side":side,"quantity":int(qty),"price":price,
   "valueCr":round(qty*price/10000000,6),"exchange":exchange,"dealType":kind})
 return out
def fetch_nse():
 jar=http.cookiejar.CookieJar();opener=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar),_redirect_handler(NSE_HOSTS))
 def get(url,referer=None):
  req=urllib.request.Request(url,headers={"User-Agent":UA,"Accept":"text/csv,application/json,text/plain,*/*","Referer":referer or BASE+"/"})
  with opener.open(req,timeout=35) as response:
   if not _allowed_response_url(response.geturl(),NSE_HOSTS):raise ValueError("NSE deal response redirected outside approved hosts")
   raw=response.read(32000001)
  if len(raw)>32000000:raise ValueError("NSE CSV exceeds 32MB")
  return raw.decode("utf-8-sig","replace")
 get(BASE+"/")
 today=_today_ist();floor=(today-dt.timedelta(days=366)).isoformat();ceiling=today.isoformat();rows=[]
 for opt,kind in (("bulk_deals","BULK"),("block_deals","BLOCK")):
  q=urllib.parse.urlencode({"optionType":opt,"from":(today-dt.timedelta(days=366)).strftime("%d-%m-%Y"),"to":today.strftime("%d-%m-%Y"),"csv":"true"})
  rows.extend(parse_csv(get(API+"?"+q,SOURCE),"NSE",kind,floor,ceiling))
 return floor,ceiling,_dedupe_deals(rows)
def fetch_nse_via_nselib():
 """Fallback adapter using the open-source nselib NSE public-data client."""
 from nselib import capital_market
 today=_today_ist();floor=(today-dt.timedelta(days=366)).isoformat();ceiling=today.isoformat()
 rows=[]
 for fn,kind in ((capital_market.bulk_deal_data,"BULK"),(capital_market.block_deals_data,"BLOCK")):
  frame=fn(from_date=(today-dt.timedelta(days=366)).strftime("%d-%m-%Y"),to_date=today.strftime("%d-%m-%Y"))
  if not hasattr(frame,"to_csv"):continue
  rows.extend(parse_csv(frame.to_csv(index=False),"NSE",kind,floor,ceiling))
 if not rows:raise ValueError("nselib returned no validated NSE deal rows")
 return floor,ceiling,_dedupe_deals(rows)

def _key(s):
 return re.sub(r"[^a-z0-9]+","",str(s).lower())

def _bse_records(payload):
 """Extract a row table from documented/observed BSE JSON envelopes."""
 if isinstance(payload,list):
  return payload if all(isinstance(x,dict) for x in payload) else None
 if not isinstance(payload,dict):return None
 for key in ("Table","Table1","data","Data","records","Records","result","Result","deals","Deals"):
  value=payload.get(key)
  if isinstance(value,list) and all(isinstance(x,dict) for x in value):return value
  if isinstance(value,dict):
   nested=_bse_records(value)
   if nested is not None:return nested
 return None

def parse_bse_rows(records, kind, trade_date, floor=None, ceiling=None, require_date=False):
 """Normalize BSE JSON/HTML rows without confusing numeric BSE codes for NSE tickers."""
 out=[]
 for row in records:
  if not isinstance(row,dict):continue
  cols={_key(k):v for k,v in row.items()}
  def pick(*names, cols=cols):
   for n in names:
    if _key(n) in cols:return cols[_key(n)]
   return None
  raw_symbol=str(pick("Security Id","Scrip ID","NSE Symbol","Symbol","Scrip Code","ScripCode","Security Code","SCRIP_CODE","SCRIP_CD","SC_CODE") or "").strip().upper()
  code=str(pick("Scrip Code","ScripCode","Security Code","SCRIP_CODE","SCRIP_CD","SC_CODE") or "").strip()
  symbol=("BSE:"+raw_symbol if raw_symbol.isdigit() else raw_symbol)
  investor=str(pick("Client Name","Client","Client / Member Name","Name of Client","CLIENT_NAME","ClientName") or "").strip()
  side=str(pick("Buy/Sell","Buy Sell","Transaction Type","Buy/Sell Type","BuySell","BUY_SELL","B/S") or "").strip().lower()
  side="buy" if side in ("buy","b","1") else "sell" if side in ("sell","s","2") else ""
  qty=_num(pick("Quantity","Quantity Traded","Qty","DEAL_QTY","QTY","QTY_TRADED"))
  price=_num(pick("Price","Trade Price","Weighted Average Price","Avg Price","DEAL_PRICE","AVG_PRICE","TRADE_PRICE"))
  parsed_date=_date(pick("Date","Trade Date","Deal Date","DealDate","DEAL_DATE"))
  if require_date and not parsed_date:continue
  date=parsed_date or trade_date
  if floor and date<floor or ceiling and date>ceiling:continue
  if not re.fullmatch(r"(?:[A-Z0-9][A-Z0-9&_.-]{0,39}|BSE:[0-9]{1,12})",symbol) or not investor or not side or not qty or not price:continue
  item={"date":date,"symbol":symbol,"name":str(pick("Security Name","Company Name","Scrip Name","SCRIP_NAME","SC_NAME") or symbol).strip(),
   "investor":investor,"classification":"Unclassified disclosed client","side":side,
   "quantity":int(qty),"price":price,"valueCr":round(qty*price/10000000,6),
   "exchange":"BSE","dealType":kind}
  if code:item["bseScripCode"]=code
  out.append(item)
 return out

def _fetch_bse_api(kind, floor, ceiling):
 """Fetch official BSE bulk/block JSON with an exchange-origin session."""
 jar=http.cookiejar.CookieJar()
 opener=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar),_redirect_handler(BSE_HOSTS))
 headers={"User-Agent":"Mozilla/5.0 (Windows NT 11.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36",
  "Accept":"application/json, text/plain, */*","Accept-Language":"en-US,en;q=0.9",
  "Origin":"https://www.bseindia.com","Referer":"https://www.bseindia.com/",
  "Connection":"keep-alive","Sec-Fetch-Site":"same-site","Sec-CH-UA":'"Google Chrome";v="155", "Chromium";v="155", "Not?A_Brand";v="99"',
  "Sec-CH-UA-Mobile":"?0","Sec-CH-UA-Platform":'"Windows"',"Cache-Control":"no-cache","DNT":"1"}
 query=urllib.parse.urlencode({"DealType":"1" if kind=="BULK" else "2","sc_code":"",
  "FDate":dt.date.fromisoformat(floor).strftime("%d/%m/%Y"),
  "TDate":dt.date.fromisoformat(ceiling).strftime("%d/%m/%Y")})
 request=urllib.request.Request(BSE_API+"?"+query,headers=headers)
 with opener.open(request,timeout=35) as response:
  if not _allowed_response_url(response.geturl(),BSE_HOSTS):raise ValueError("BSE deal response redirected outside approved hosts")
  raw=response.read(16000001)
 if len(raw)>16000000:raise ValueError("BSE deal response exceeds 16MB")
 payload=json.loads(raw.decode("utf-8-sig","replace"))
 records=_bse_records(payload)
 if records is None:raise ValueError("Unexpected BSE API response schema: "+str(list(payload)[:12] if isinstance(payload,dict) else type(payload).__name__))
 return records

def fetch_bse_today():
 """Use the official BSE API for a rolling seven-day bulk/block window."""
 today=_today_ist()
 floor=(today-dt.timedelta(days=7)).isoformat();ceiling=today.isoformat()
 rows=[];errors=[];verified=0
 for kind in ("BULK","BLOCK"):
  try:
   records=_fetch_bse_api(kind,floor,ceiling)
   parsed=parse_bse_rows(records,kind,ceiling,floor,ceiling,require_date=True)
   if records and not parsed:
    sample=records[0] if isinstance(records[0],dict) else {}
    keys=list(sample)[:40]
    date_values={k:str(v)[:40] for k,v in sample.items() if "date" in str(k).lower() or str(k).lower().endswith("dt")}
    raise ValueError("BSE API row schema keys="+json.dumps(keys)+" date_fields="+json.dumps(date_values))
   rows.extend(parsed);verified+=1
  except Exception as exc:
   errors.append(kind+" API: "+type(exc).__name__+": "+str(exc)[:220])
 # Last-resort public HTML adapter. It is only used for API failures and never
 # overwrites validated API rows. Keep errors visible if the fallback also fails.
 if verified<2:
  try:
   import importlib
   importlib.import_module("bseindia")
   equity=importlib.import_module("bseindia.equity")
   funcs={"BULK":equity.bulk_deal_as_on_today,"BLOCK":equity.block_deal_as_on_today}
   for kind in ("BULK","BLOCK"):
    if any(e.startswith(kind+" API:") for e in errors):
     try:
      frame=funcs[kind]()
      records=frame.to_dict(orient="records") if hasattr(frame,"to_dict") else []
      parsed=parse_bse_rows(records,kind,ceiling,floor,ceiling,require_date=True)
      if records and not parsed:raise ValueError("BSE HTML table schema not recognised")
      rows.extend(parsed);verified+=1
      errors=[e for e in errors if not e.startswith(kind+" API:")]
     except Exception as exc:
      errors.append(kind+" HTML fallback: "+type(exc).__name__+": "+str(exc)[:180])
  except Exception as exc:
   errors.append("HTML adapter import: "+type(exc).__name__+": "+str(exc)[:180])
 return ceiling,floor,_dedupe_deals(rows),errors,verified

def main(argv):
 out=Path(argv[1] if len(argv)>1 else "_site/data")
 today=_today_ist();floor=(today-dt.timedelta(days=366)).isoformat();ceiling=today.isoformat()
 rows=[];nse_errors=[]
 try:
  floor,ceiling,rows=fetch_nse()
  nse_status="verified"
 except Exception as direct_exc:
  nse_errors=["official endpoint: "+type(direct_exc).__name__]
  try:
   floor,ceiling,rows=fetch_nse_via_nselib()
   nse_status="verified_via_nselib"
  except Exception as lib_exc:
   nse_status="unavailable";nse_errors.append("nselib fallback: "+type(lib_exc).__name__)
 bse_rows=[];bse_errors=["BSE API not attempted"];bse_floor=(today-dt.timedelta(days=7)).isoformat();bse_verified=0
 try:
  ceiling,bse_floor,bse_rows,bse_errors,bse_verified=fetch_bse_today()
 except Exception as exc:
  bse_errors=[type(exc).__name__+": "+str(exc)[:220]]
 rows.extend(bse_rows)
 bse_status="verified" if bse_verified==2 else "partial" if bse_verified else "unavailable"
 print(f"BSE deals: {len(bse_rows)} rows; {bse_verified}/2 sources verified; {bse_floor} to {ceiling}")
 for error in bse_errors:print("BSE source warning:",error)
 if not rows:raise SystemExit("No valid NSE or BSE deal rows; refusing to overwrite previous snapshot")
 bulk=sum(r["dealType"]=="BULK" for r in rows);block=len(rows)-bulk
 payload={"schema":3,"checked_at_utc":dt.datetime.now(dt.timezone.utc).isoformat(),"window_start":floor,"window_end":ceiling,
  "count":len(rows),"bulk_count":bulk,"block_count":block,
  "sources":{"NSE":{"status":nse_status,"url":SOURCE,"coverage":"rolling 366-day historical CSV" if nse_status.startswith("verified") else None,"rows":sum(r["exchange"]=="NSE" for r in rows),"errors":nse_errors,"source_terms_status":"not_assessed"},
   "BSE":{"status":bse_status,"url":BSE_SOURCE,"coverage":"official BSE bulk/block API, rolling 7-calendar-day window" if bse_verified else None,
    "rows":len(bse_rows),"errors":bse_errors,"api":"https://api.bseindia.com/BseIndiaAPI/api/BulkDealData_ng/w","window_start":bse_floor,"window_end":ceiling,"source_terms_status":"not_assessed"}},
  "classification":"Disclosed clients are not automatically FII or DII.","rows":rows}
 out.mkdir(parents=True,exist_ok=True);tmp=out/"live-deals.json.tmp"
 tmp.write_text(json.dumps(payload,separators=(",",":"),ensure_ascii=False),encoding="utf-8");tmp.replace(out/"live-deals.json")
 bse_status=payload["sources"]["BSE"]["status"]
 print(f"NSE/BSE deals {len(rows)} rows; {bulk} bulk, {block} block; {floor} to {ceiling}. NSE={nse_status}; BSE={bse_status}.")
if __name__=="__main__":main(sys.argv)
