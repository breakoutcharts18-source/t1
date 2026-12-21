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
def main(argv):
 out=Path(argv[1] if len(argv)>1 else "_site/data");floor,ceiling,rows=fetch_nse()
 if not rows:raise SystemExit("No valid NSE deal rows; refusing to overwrite previous snapshot")
 bulk=sum(r["dealType"]=="BULK" for r in rows);block=len(rows)-bulk
 payload={"schema":2,"checked_at_utc":dt.datetime.now(dt.timezone.utc).isoformat(),"window_start":floor,"window_end":ceiling,
  "count":len(rows),"bulk_count":bulk,"block_count":block,
  "sources":{"NSE":{"status":"verified","url":SOURCE,"coverage":"rolling 366-day historical CSV","rows":len(rows)},
   "BSE":{"status":"not_ingested","url":BSE_SOURCE,"coverage":None,"note":"Official historical page identified; stable public CSV/API not validated. No BSE rows inferred."}},
  "classification":"Disclosed clients are not automatically FII or DII.","rows":rows}
 out.mkdir(parents=True,exist_ok=True);tmp=out/"live-deals.json.tmp"
 tmp.write_text(json.dumps(payload,separators=(",",":"),ensure_ascii=False),encoding="utf-8");tmp.replace(out/"live-deals.json")
 print(f"NSE deals {len(rows)} rows; {bulk} bulk, {block} block; {floor} to {ceiling}. BSE pending.")
if __name__=="__main__":main(sys.argv)
