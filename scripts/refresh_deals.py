#!/usr/bin/env python3
"""Fetch and validate rolling one-year NSE official bulk/block CSV disclosures."""
from __future__ import annotations
import csv,datetime as dt,http.cookiejar,io,json,re,sys,urllib.parse,urllib.request
from pathlib import Path
BASE="https://www.nseindia.com"; API=BASE+"/api/historicalOR/bulk-block-short-deals"
UA="Mozilla/5.0 (compatible; T1InstitutionalResearch/1.0)"
SOURCE="https://www.nseindia.com/report-detail/display-bulk-and-block-deals"
BSE_SOURCE="https://www.bseindia.com/markets/equity/EQReports/BulknBlockDeals.aspx"
def _date(raw):
 for fmt in ("%d-%b-%Y","%d-%B-%Y","%d-%m-%Y","%Y-%m-%d"):
  try:return dt.datetime.strptime(str(raw or "").strip(),fmt).date().isoformat()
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
 jar=http.cookiejar.CookieJar();opener=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
 def get(url,referer=None):
  req=urllib.request.Request(url,headers={"User-Agent":UA,"Accept":"text/csv,application/json,text/plain,*/*","Referer":referer or BASE+"/"})
  with opener.open(req,timeout=35) as response:raw=response.read(32000001)
  if len(raw)>32000000:raise ValueError("NSE CSV exceeds 32MB")
  return raw.decode("utf-8-sig","replace")
 get(BASE+"/")
 today=dt.date.today();floor=(today-dt.timedelta(days=366)).isoformat();ceiling=today.isoformat();rows=[]
 for opt,kind in (("bulk_deals","BULK"),("block_deals","BLOCK")):
  q=urllib.parse.urlencode({"optionType":opt,"from":(today-dt.timedelta(days=366)).strftime("%d-%m-%Y"),"to":today.strftime("%d-%m-%Y"),"csv":"true"})
  rows.extend(parse_csv(get(API+"?"+q,SOURCE),"NSE",kind,floor,ceiling))
 unique={}
 for r in rows:
  key=tuple(r[k] for k in ("date","symbol","investor","side","exchange","dealType","quantity","price"));unique[key]=r
 return floor,ceiling,sorted(unique.values(),key=lambda r:(r["date"],r["symbol"],r["investor"]))
def fetch_nse_via_nselib():
 """Fallback adapter using the open-source nselib NSE public-data client."""
 from nselib import capital_market
 today=dt.date.today();floor=(today-dt.timedelta(days=366)).isoformat();ceiling=today.isoformat()
 rows=[]
 for fn,kind in ((capital_market.bulk_deal_data,"BULK"),(capital_market.block_deals_data,"BLOCK")):
  frame=fn(from_date=(today-dt.timedelta(days=366)).strftime("%d-%m-%Y"),to_date=today.strftime("%d-%m-%Y"))
  if not hasattr(frame,"to_csv"):continue
  rows.extend(parse_csv(frame.to_csv(index=False),"NSE",kind,floor,ceiling))
 if not rows:raise ValueError("nselib returned no validated NSE deal rows")
 return floor,ceiling,rows

def _key(s):
 return re.sub(r"[^a-z0-9]+","",str(s).lower())

def parse_bse_rows(records, kind, trade_date):
 """Normalize the public BSE daily bulk/block table; reject ambiguous schemas."""
 out=[]
 for row in records:
  cols={_key(k):v for k,v in row.items()}
  def pick(*names):
   for n in names:
    if _key(n) in cols:return cols[_key(n)]
   return None
  symbol=str(pick("Security Id","Scrip ID","NSE Symbol","Symbol") or "").strip().upper()
  investor=str(pick("Client Name","Client","Client / Member Name","Name of Client") or "").strip()
  side=str(pick("Buy/Sell","Buy Sell","Transaction Type","Buy/Sell Type") or "").strip().lower()
  side="buy" if side in ("buy","b") else "sell" if side in ("sell","s") else ""
  qty=_num(pick("Quantity","Quantity Traded","Qty"))
  price=_num(pick("Price","Trade Price","Weighted Average Price","Avg Price"))
  if not re.fullmatch(r"(?=.*[A-Z])[A-Z0-9][A-Z0-9&_.-]{0,39}",symbol) or not investor or not side or not qty or not price:continue
  out.append({"date":trade_date,"symbol":symbol,"name":str(pick("Security Name","Company Name") or symbol).strip(),
   "investor":investor,"classification":"Unclassified disclosed client","side":side,
   "quantity":int(qty),"price":price,"valueCr":round(qty*price/10000000,6),
   "exchange":"BSE","dealType":kind})
 return out

def fetch_bse_today():
 """Use the open-source bseindia wrapper for BSE's published daily tables."""
 import importlib
 importlib.import_module("bseindia")
 equity=importlib.import_module("bseindia.equity")
 today=dt.date.today().isoformat()
 rows=[]
 errors=[]
 for fn,kind in ((equity.bulk_deal_as_on_today,"BULK"),(equity.block_deal_as_on_today,"BLOCK")):
  try:
   frame=fn()
   records=frame.to_dict(orient="records") if hasattr(frame,"to_dict") else []
   parsed=parse_bse_rows(records,kind,today)
   if records and not parsed: errors.append(kind+": unexpected BSE columns or invalid rows")
   rows.extend(parsed)
  except Exception as exc:
   errors.append(kind+": "+type(exc).__name__+": "+str(exc)[:240])
 return today,rows,errors

def main(argv):
 out=Path(argv[1] if len(argv)>1 else "_site/data")
 today=dt.date.today();floor=(today-dt.timedelta(days=366)).isoformat();ceiling=today.isoformat()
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
 bse_rows=[];bse_errors=["bseindia package unavailable"]
 try:
  ceiling,bse_rows,bse_errors=fetch_bse_today()
 except Exception as exc:
  bse_errors=[type(exc).__name__]
 rows.extend(bse_rows)
 if not rows:raise SystemExit("No valid NSE or BSE deal rows; refusing to overwrite previous snapshot")
 bulk=sum(r["dealType"]=="BULK" for r in rows);block=len(rows)-bulk
 payload={"schema":3,"checked_at_utc":dt.datetime.now(dt.timezone.utc).isoformat(),"window_start":floor,"window_end":ceiling,
  "count":len(rows),"bulk_count":bulk,"block_count":block,
  "sources":{"NSE":{"status":nse_status,"url":SOURCE,"coverage":"rolling 366-day historical CSV" if nse_status.startswith("verified") else None,"rows":sum(r["exchange"]=="NSE" for r in rows),"errors":nse_errors},
   "BSE":{"status":"verified" if bse_rows else "unavailable","url":BSE_SOURCE,"coverage":"current-day published bulk/block tables only" if bse_rows else None,
    "rows":len(bse_rows),"errors":bse_errors}},
  "classification":"Disclosed clients are not automatically FII or DII.","rows":rows}
 out.mkdir(parents=True,exist_ok=True);tmp=out/"live-deals.json.tmp"
 tmp.write_text(json.dumps(payload,separators=(",",":"),ensure_ascii=False),encoding="utf-8");tmp.replace(out/"live-deals.json")
 bse_status=payload["sources"]["BSE"]["status"]
 print(f"NSE/BSE deals {len(rows)} rows; {bulk} bulk, {block} block; {floor} to {ceiling}. NSE={nse_status}; BSE={bse_status}.")
if __name__=="__main__":main(sys.argv)
