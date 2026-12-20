  // Never send device data to the runner. Reopen an original setup using
  // the same 22 dated bars and the same trigger functions on this device.
  const frozenView=(()=>{
    const fee=.40;
    /* ENTRY MATH */
    const uid=async(sym,rows)=>{
      const bytes=new TextEncoder().encode(JSON.stringify([sym,rows]));
      const hash=await crypto.subtle.digest('SHA-256',bytes);
      return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
    };
    let generation=0;
    async function match(node,record,ids,method,h){
      const g=++generation,day=record.d;
      if(!ids.length){node.textContent='No signals on this date.';return}
      if(mode!=='actual'||!window.crypto?.subtle){
        node.textContent='Individual entries need matching EOD history on this device. Server totals remain available.';return;
      }
      const tickers=metrics.filter(x=>!x.unverifiedBridge&&!x.excluded&&data[x.symbol]?.length>=22);
      const series=data,found=new Map(),wanted=new Set(ids);
      node.textContent='Matching saved signals on this device…';
      for(let j=0;j<tickers.length&&found.size<wanted.size;j+=48){
        if(g!==generation||!node.isConnected||series!==data)return;
        await Promise.all(tickers.slice(j,j+48).map(async x=>{
          const a=series[x.symbol];
          let i=a.length-1;while(i>=21&&a[i][0]>day)i--;
          if(i<21||a[i][0]!==day)return;
          const key=await uid(x.symbol,a.slice(i-21,i+1));
          if(wanted.has(key))found.set(key,{s:x.symbol,a,i,pivot:Math.max(...a.slice(i-20,i).map(b=>b[2]))});
        }));
      }
      if(g!==generation||!node.isConnected||series!==data)return;
      const days=[day];
      for(let t=Date.parse(day)+86400000;t<=Date.parse(session)&&days.length<=50;t+=86400000){
        const d=new Date(t).toISOString().slice(0,10);
        if(Swing.session(d))days.push(d);
      }
      const rows=ids.map((id,rank)=>{
        const p=found.get(id);
        if(!p)return [rank+1,'History unmatched','—','—','—','—','—','—'];
        const {a,i}=p,delay=triggers(p,days,0)[method],n=typeof delay==='number'?delay+1:0;
        const entered=n&&days[n]&&a[i+n]?.[0]===days[n]&&a[i+n][5]>0;
        const r=measure(p,0,delay,h,days,{});
        const status=typeof r==='string'?({skip:'No trigger',pending:'Pending',check:'Check'})[r]:signed(r.net,'%',2);
        return [rank+1,badge(p.s),fmt(p.pivot,2),fmt(a[i][3],2),
          entered?esc(days[n])+' · ₹'+fmt(a[i+n][1],2):'—',status,signed(r.up),signed(r.down)];
      });
      node.innerHTML=table(['Rank','Stock','Pivot ₹','Signal low ₹','Entry','Net','Best','Worst'],rows)+
        '<p>'+found.size+' of '+ids.length+' matched. Entries and excursions use your EOD series. Adjustments or missing bars can differ from the server. A signal low is a reference level, not an automatic exit.</p>';
    }
    return {match};
  })();
  function individual(records){
    const slot=$('enIndividuals');if(!slot||!records.length)return;
    const {regime,key,period}=trial;
    const saved=records.filter(x=>regime==='All'||x.state===regime).slice().reverse();
    if(!saved.length)return;
    slot.innerHTML=`<details><summary>Review individual signals on this device</summary>
      <div class="sw-fields"><label>Saved session<select id="enDate">${saved.map(x=>`<option value="${esc(x.d)}">${esc(x.d)} · ${x.ids[key].length} signals</option>`).join('')}</select></label>
      <label>Method<select id="enMethod">${Object.entries(methods).map(([v,label])=>`<option value="${v}">${label}</option>`).join('')}</select></label></div>
      <div id="enMatch" role="status"></div></details>`;
    const update=()=>{
      if(!slot.isConnected||!slot.firstChild.open)return;
      const row=saved.find(x=>x.d===$('enDate').value),node=$('enMatch');
      frozenView.match(node,row,row.ids[key],$('enMethod').value,period).catch(()=>{node.textContent='Could not match the local history.'});
    };
    slot.firstChild.ontoggle=update;
    $('enDate').onchange=$('enMethod').onchange=update;
  }
