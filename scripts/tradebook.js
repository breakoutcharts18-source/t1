/* Local Zerodha cash-equity fills. Amounts are estimates, not contract notes. */
const Tradebook=(()=>{
  'use strict';
  const money=n=>Math.round(n*100)/100;
  const validDay=d=>/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
  const columns=['symbol','isin','trade_date','exchange','segment','trade_type','quantity','price','trade_id','order_id','order_execution_time'];
  function parse(table){
    const first=table.findIndex(r=>r.some(c=>c.trim().toLowerCase()==='order_execution_time'));
    if(first<0)throw Error('Use a standard equity tradebook CSV with execution times.');
    const header=table[first].map(x=>x.trim().toLowerCase());
    const missing=columns.filter(k=>!header.includes(k));
    if(missing.length)throw Error('Missing columns: '+missing.join(', '));
    const fills=[];let excluded=0;
    for(let i=first+1;i<table.length;i++){
      const row=table[i], value=k=>(row[header.indexOf(k)]||'').trim();
      const isin=value('isin').toUpperCase(),symbol=value('symbol').toUpperCase(),exchange=value('exchange').toUpperCase();
      if(value('segment').toUpperCase()!=='EQ'||!isin.startsWith('INE')||!['NSE','BSE'].includes(exchange)||['IV','RR','GB','MF'].includes(value('series').toUpperCase())){excluded++;continue}
      const side=value('trade_type').toLowerCase(),day=value('trade_date'),ts=value('order_execution_time').replace(' ','T').slice(0,19);
      const qty=Number(value('quantity')),price=money(Number(value('price'))),id=value('trade_id'),order=value('order_id');
      if(!/^[A-Z0-9&_.-]{1,40}$/.test(symbol)||!/^[A-Z0-9]{12}$/.test(isin)||!validDay(day)||!['buy','sell'].includes(side)
        ||!Number.isSafeInteger(qty)||qty<1||!Number.isFinite(price)||price<=0||!id||!order||!validDay(ts.slice(0,10))
        ||!/^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(ts)||ts.slice(0,10)!==day)
        throw Error('Invalid fill on row '+(i+1)+'. Review the CSV and retry.');
      fills.push({symbol,isin,exchange,ts,qty:side==='buy'?qty:-qty,price,order,key:[day,exchange,isin,id].join('|')});
    }
    if(!fills.length)throw Error('No eligible cash-equity fills found. Check the segment and ISIN.');
    return {fills,excluded};
  }
  function merge(old,incoming){
    const map=new Map(old.map(f=>[f.key,f]));
    for(const f of incoming){
      const prev=map.get(f.key);
      if(prev&&['symbol','isin','ts','exchange','price','qty','order'].some(k=>prev[k]!==f[k]))
        throw Error('Conflicting trade ID for '+f.symbol+' on '+f.ts.slice(0,10)+'. Saved book unchanged.');
      map.set(f.key,f);
    }
    return [...map.values()].sort((a,b)=>a.ts.localeCompare(b.ts));
  }
  // https://zerodha.com/charges/ . Split mixed intraday/delivery days pro rata.
  function charges(fills){
    const days=new Map(),debits=new Set();
    for(const f of fills){
      const d=f.ts.slice(0,10), key=d+f.exchange;
      if(!days.has(key))days.set(key,{d,ex:f.exchange,b:0,s:0,bq:0,sq:0,orders:new Map()});
      const day=days.get(key),side=f.qty>0?'b':'s',v=f.price*Math.abs(f.qty),order=side+f.order;
      day[side]+=v;day[side+'q']+=Math.abs(f.qty);
      day.orders.set(order,(day.orders.get(order)||0)+v);
    }
    let fees=0,stt=0;
    for(const {d,ex,b,s,bq,sq,orders} of days.values()){
      const same=Math.min(bq,sq),total=b+s;
      const intraBuy=same?b*same/bq:0,intraSell=same?s*same/sq:0;
      const stamp=(b-intraBuy)*.00015+intraBuy*.00003;
      stt+=Math.abs(bq-sq)*total/(bq+sq)*.001+intraSell*.00025;
      let brokerage=0;
      for(const [key,amt] of orders)brokerage+=Math.min(20,amt*.0003*same/(key[0]==='b'?bq:sq));
      const turnover=total*((ex==='NSE'?.0000307:.0000375)+.000001);
      fees+=stamp+(brokerage+turnover)*1.18;
      if(sq>bq)debits.add(d);
    }
    return {stt:money(stt),fees:money(fees+stt+debits.size*15.34)};
  }
  function cycles(fills){
    const groups=new Map(),closed=[],open=[],unknown=[];
    for(const f of fills){
      if(!groups.has(f.isin))groups.set(f.isin,[]);
      groups.get(f.isin).push(f);
    }
    for(const group of groups.values()){
      let run=0,attempt=0,bad=false,part=[],pending=[];
      for(const f of group){
        run+=f.qty;part.push(f);
        if(run<0){bad=true;break}
        if(run)continue;
        const buys=part.filter(v=>v.qty>0),sells=part.filter(v=>v.qty<0);
        const sum=items=>money(items.reduce((s,v)=>s+v.price*Math.abs(v.qty),0));
        const qty=buys.reduce((s,v)=>s+v.qty,0),cost=sum(buys),received=sum(sells);
        const gross=money(received-cost),{fees,stt}=charges(part);
        const first=part[0],start=first.ts,exit=f.ts;
        pending.push({symbol:first.symbol,key:first.key,start,exit,attempt:++attempt,qty,cost,avg:cost/qty,sold:received/qty,
          fees,stt,gross,net:money(gross-fees),partial:new Set(sells.map(v=>v.order)).size>1,
          intraday:start.slice(0,10)===exit.slice(0,10),fills:part});
        part=[];
      }
      if(bad){unknown.push(group[0].symbol);continue}
      closed.push(...pending);
      if(run)open.push({symbol:part[0].symbol,qty:run});
    }
    closed.sort((a,b)=>a.exit.localeCompare(b.exit));
    return {closed,open,unknown};
  }
  return {parse,merge,cycles,charges};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=Tradebook;
