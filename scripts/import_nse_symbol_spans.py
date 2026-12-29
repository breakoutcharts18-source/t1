#!/usr/bin/env python3
"""Import pinned ISIN-linked ticker spans; never infer ISINs for unkeyed aliases."""
from __future__ import annotations
import argparse,csv,hashlib,json,re
from collections import defaultdict
from datetime import date
from pathlib import Path
SCHEMA="t1-nse-isin-symbol-spans-v1"
REPO="marketcalls/india-index-pit-universe"
URL="https://github.com/marketcalls/india-index-pit-universe"
ISIN_RE=re.compile(r"^[A-Z]{2}[A-Z0-9]{10}$")
SYMBOL_RE=re.compile(r"^[A-Z0-9&_.-]{1,40}$")
REQUIRED={"isin","symbol","first_traded","last_traded","current_or_last_symbol","event_type","event_date","successor","source"}
def parse_date(value,field,optional=False):
 value=str(value or "").strip()
 if not value and optional:return None
 try:d=date.fromisoformat(value)
 except ValueError as exc:raise ValueError(f"Invalid {field}: {value!r}") from exc
 if d.isoformat()!=value:raise ValueError(f"Non-canonical {field}: {value!r}")
 return value
def import_csv(path:Path,*,commit:str,as_of_date:str):
 if not re.fullmatch(r"[0-9a-f]{40}",commit):raise ValueError("Pinned source commit must be a full 40-character lowercase SHA")
 as_of=parse_date(as_of_date,"as_of_date")
 raw=path.read_bytes()
 if not raw or len(raw)>10_000_000:raise ValueError("Symbol-span CSV is empty or exceeds the 10 MB safety limit")
 spans=[];unlinked=0;unobserved=0;seen=set()
 with path.open("r",encoding="utf-8-sig",newline="") as handle:
  reader=csv.DictReader(handle)
  if not reader.fieldnames:raise ValueError("Symbol-span CSV has no header")
  cols={str(n).strip().lower():n for n in reader.fieldnames}
  missing=sorted(REQUIRED-set(cols))
  if missing:raise ValueError("Symbol-span CSV missing columns: "+", ".join(missing))
  for line,row in enumerate(reader,start=2):
   v=lambda key, row=row:str(row.get(cols[key]) or "").strip()
   isin=v("isin").upper();symbol=v("symbol").upper()
   if not isin:unlinked+=1;continue
   if not ISIN_RE.fullmatch(isin):raise ValueError(f"Invalid ISIN at CSV line {line}: {isin!r}")
   if not SYMBOL_RE.fullmatch(symbol):raise ValueError(f"Invalid symbol at CSV line {line}: {symbol!r}")
   first_raw=v("first_traded");last_raw=v("last_traded")
   if not first_raw and not last_raw:
    unobserved+=1;continue
   if not first_raw or not last_raw:raise ValueError(f"Incomplete observed trading interval at CSV line {line}")
   first=parse_date(first_raw,f"first_traded at line {line}")
   last=parse_date(last_raw,f"last_traded at line {line}")
   event_date=parse_date(v("event_date"),f"event_date at line {line}",True)
   current=v("current_or_last_symbol").upper()
   if not SYMBOL_RE.fullmatch(current):raise ValueError(f"Invalid current_or_last_symbol at CSV line {line}")
   if first>last or last>as_of or (event_date and event_date>as_of):raise ValueError(f"Invalid or future trading interval at CSV line {line}")
   event_type=v("event_type");source=v("source")
   if not event_type or not source:raise ValueError(f"Missing event_type/source at CSV line {line}")
   key=(isin,symbol,first,last)
   if key in seen:raise ValueError(f"Duplicate ISIN/symbol interval at CSV line {line}")
   seen.add(key)
   spans.append({"isin":isin,"symbol":symbol,"firstTraded":first,"lastTraded":last,"currentOrLastSymbol":current,
    "eventType":event_type,"eventDate":event_date,"successor":v("successor").upper() or None,"source":source})
 if not spans:raise ValueError("No ISIN-linked symbol spans remain")
 for field in ("isin","symbol"):
  groups=defaultdict(list)
  for row in spans:groups[row[field]].append(row)
  for key,rows in groups.items():
   rows.sort(key=lambda x:(x["firstTraded"],x["lastTraded"],x["symbol"]))
   for previous,current in zip(rows,rows[1:]):
    if current["firstTraded"]<=previous["lastTraded"]:raise ValueError(f"Overlapping {field} intervals for {key}")
 spans.sort(key=lambda x:(x["isin"],x["firstTraded"],x["symbol"]))
 isins={x["isin"] for x in spans};symbols={x["symbol"] for x in spans}
 return {"schema":SCHEMA,"market":"NSE","identityKey":"ISIN","asOfDate":as_of,
  "coverage":{"spans":len(spans),"uniqueIsins":len(isins),"uniqueSymbols":len(symbols),
   "firstDate":min(x["firstTraded"] for x in spans),"latestDate":max(x["lastTraded"] for x in spans),"unlinkedAliasRowsExcluded":unlinked,"unobservedIsinRowsExcluded":unobserved},
  "methodology":{"identity":"Only explicit ISIN-linked symbol spans are used; unkeyed rename rows are not assigned to securities.",
   "interval":"first_traded and last_traded are inclusive observed trading-date boundaries.",
   "scope":"Stocks represented in the source's tracked index universes; not a complete all-NSE-security archive.",
   "historicalLimit":"Source symbol-map coverage begins 2014-08-01; dates outside a span remain unresolved unless another validated identity source covers them."},
  "source":{"repository":REPO,"url":URL,"file":"symbol_map.csv","revision":commit,"license":"MIT","asOfDate":as_of,
   "sha256":hashlib.sha256(raw).hexdigest(),"dataCaveat":"Independent reconstruction from NSE bhavcopy continuity and official change notices; not an exchange-certified all-market archive."},
  "spans":spans}
def main():
 p=argparse.ArgumentParser(description=__doc__);p.add_argument("--csv",type=Path,required=True);p.add_argument("--commit",required=True);p.add_argument("--as-of-date",required=True);p.add_argument("--output",type=Path,required=True);a=p.parse_args()
 payload=import_csv(a.csv,commit=a.commit,as_of_date=a.as_of_date);a.output.parent.mkdir(parents=True,exist_ok=True)
 tmp=a.output.with_suffix(a.output.suffix+".tmp");tmp.write_text(json.dumps(payload,ensure_ascii=False,separators=(",",":")),encoding="utf-8");tmp.replace(a.output)
 print("Imported pinned NSE ISIN symbol spans:",json.dumps(payload["coverage"],sort_keys=True));return 0
if __name__=="__main__":raise SystemExit(main())
