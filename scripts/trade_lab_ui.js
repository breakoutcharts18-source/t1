/* Edge Lab dialog. Pure renderers are exported for tests; DOM wiring only runs inside the terminal page. */
(()=>{
  'use strict';
  const Lab=typeof TradeLab!=='undefined'?TradeLab:require('./trade_lab.js');
  const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const num=(n,d=2)=>Number.isFinite(n)?(+n).toFixed(d):'—';
  const pct=(n,d=1)=>Number.isFinite(n)?num(n,d)+'%':'—';
  const share=(n,d=0)=>Number.isFinite(n)?num(100*n,d)+'%':'—';
  const sign=(n,d=2)=>Number.isFinite(n)?(n>0?'+':'')+num(n,d):'—';
  const tone=n=>n>0?'sw-up':n<0?'sw-down':'';
  const table=(titles,rows)=>`<div class="sw-scroll"><table><thead><tr>${titles.map(t=>`<th>${t}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>'<tr>'+r.map(c=>`<td>${c}</td>`).join('')+'</tr>').join('')}</tbody></table></div>`;
  const call=(head,body)=>`<div class="sw-call"><b>${head}</b><p>${body}</p></div>`;
  const note=t=>`<p class="lab-note">${t}</p>`;

  function renderFalse(model,today){
    if(!model?.ok)return call('Not enough history',escape(model?.reason||'No completed breakouts found.'));
    const verdict=model.reliable
      ?call('Informative on held-out data',`Trained before ${escape(model.split)}, graded after it. AUC ${num(model.auc,2)} against ${num(model.extAuc,2)} for “how far above the pivot” alone. Higher-risk breakouts failed ${share(model.bins[2].actual)} of the time against ${share(model.bins[0].actual)} for lower-risk.`)
      :call('Not reliable enough to lean on',`On the held-out period the model scored AUC ${num(model.auc,2)} against ${num(model.extAuc,2)} for distance above the pivot alone, or the risk bands did not separate. Treat the labels below as context only.`);
    const bands=table(['Band (held-out period)','Breakouts','Model said','Actually failed'],
      model.bins.map(b=>[escape(b.name),b.n,share(b.predicted),share(b.actual)]));
    const rows=(today||[]).length?table(['Symbol','Failure risk','Band','Raised by'],
      today.map(r=>[escape(r.s),share(r.p),escape(r.band),escape(r.why.join(' · ')||'—')])):'<p>No stock crossed its 20-day high on the latest session.</p>';
    const drivers=table(['Signal','Effect on failure risk'],model.drivers.slice(0,5).map(d=>[escape(d.name),
      `<span class="${d.weight>0?'sw-down':'sw-up'}">${d.weight>0?'Raises':'Lowers'} · ${num(Math.abs(d.weight),2)}</span>`]));
    return `${verdict}
      <div class="sw-metrics"><div class="sw-metric"><small>Completed breakouts</small><strong>${model.trainN+model.testN}</strong></div>
      <div class="sw-metric"><small>Failure rate</small><strong>${share(model.rate)}</strong></div>
      <div class="sw-metric"><small>Test breakouts</small><strong>${model.testN}</strong></div></div>
      <h3>Does it separate failures?</h3>${bands}
      <h3>Latest breakouts · ${today?.length??0}</h3>${rows}
      <h3>What moves the risk</h3>${drivers}
      ${note('A failure is a close back under the pivot within five sessions. That is partly mechanical: a close barely above the pivot fails more easily, so the model has to beat a distance-only baseline before it is called informative. It estimates failure frequency, not profit. Uses today’s surviving stocks.')}`;
  }

  const label=(map,k)=>escape(map[k]||k);
  function renderOptimise(res){
    if(!res?.ok)return call('Not enough history',escape(res?.reason||'No breakout events.'));
    const b=res.best,base=res.baseline;
    const rule=b&&`${label(Lab.ENTRY,b.entry)} · ${label(Lab.STOP,b.stop)} · ${label(Lab.EXIT,b.exit)}`;
    const range=c=>`${sign(c.lo95)} to ${sign(c.hi95)}R`;
    const head=!b?call('No rule had enough trades',`Needed 60 training trades per rule. ${res.events} events were available.`)
      :res.verdict==='held'
      ?call('Best rule held up out of sample',`${rule}. Training ${sign(b.train.exp)}R over ${b.train.n} trades. Later period ${sign(b.test.exp)}R over ${b.test.n} trades, 95% range ${range(b.test)}, which stays above zero.`)
      :res.verdict==='weak'
      ?call('Positive later, but within noise',`${rule}. Training ${sign(b.train.exp)}R, later period ${sign(b.test.exp)}R over ${b.test.n} trades, but the 95% range ${range(b.test)} includes zero. Not enough to adopt.`)
      :call('Best rule did not hold up',`${rule} made ${sign(b.train.exp)}R in training and ${sign(b.test.exp)}R over ${b.test.n} later trades. Do not adopt it on this evidence.`);
    const line=c=>[label(Lab.ENTRY,c.entry),label(Lab.STOP,c.stop),label(Lab.EXIT,c.exit),share(c.train.traded),c.train.n,
      `<span class="${tone(c.train.exp)}">${sign(c.train.exp)}R</span>`,c.test.n,
      `<span class="${tone(c.test.exp)}">${sign(c.test.exp)}R</span><small>${Number.isFinite(c.test.lo95)?range(c.test):'—'}</small>`,
      pct(c.test.win,0),num(c.test.pf,2),num(c.test.dd,1)+'R'];
    const heads=['Entry','Stop','Exit','Trades taken','Train n','Train exp.','Test n','Test exp.','Test wins','Test PF','Test drawdown'];
    const marg=(k,t)=>`<h3>${t}</h3>`+table(['Option','Rules','Train avg','Test avg'],res.marginals[k].map(r=>[escape(r.name),r.combos,
      `<span class="${tone(r.train)}">${sign(r.train)}R</span>`,`<span class="${tone(r.test)}">${sign(r.test)}R</span>`]));
    return `${head}
      <div class="sw-metrics"><div class="sw-metric"><small>Rules tested</small><strong>${res.tested}</strong></div>
      <div class="sw-metric"><small>Positive in both periods</small><strong>${res.survivors} / ${res.qualified}</strong></div>
      <div class="sw-metric"><small>Breakouts used</small><strong>${res.events}</strong></div>
      <div class="sw-metric"><small>Test period from</small><strong>${escape(res.cut)}</strong></div></div>
      ${base?`<p>Plain baseline (next open · signal-day low · close under SMA 20): train ${sign(base.train.exp)}R, test ${sign(base.test.exp)}R.</p>`:''}
      ${res.folds?`<h3>Leading rule in four consecutive periods</h3>${table(['Period','Trades','Expectancy','Win rate'],res.folds.map(f=>[escape(f.from)+' → '+escape(f.to),f.n,`<span class="${tone(f.exp)}">${sign(f.exp)}R</span>`,pct(f.win,0)]))}<p>${res.folds.filter(f=>f.exp>0).length} of ${res.folds.length} periods positive.</p>`:''}
      <h3>Top rules by training expectancy</h3>${res.top.length?table(heads,res.top.map(line)):'<p>None qualified.</p>'}
      ${marg('entry','Entry rules, averaged over all stops and exits')}${marg('stop','Stops, averaged')}${marg('exit','Exits, averaged')}
      ${note(`1R is entry minus stop; each trade is capped at ±10R and stops tighter than 1% or wider than 15% are skipped, so “Trades taken” shows how many signals each rule actually traded. Ranges group trades by week because stocks break out together. Costs of ${Lab.FEE}% per round trip are deducted. A stop and a target inside one bar resolves to the stop. Gaps fill at the open. Daily bars cannot see intraday order. With ${res.tested} rules tried, one will look good by luck, so the later-period column is what counts. Breakouts are 20-day high crosses 0–5% above the pivot.`)}`;
  }

  function renderSector(res){
    if(!res?.ok)return call('Not enough history',escape(res?.reason||'No setups found.'));
    const cell=c=>!c||!c.n?'<span class="lab-dim">—</span>':
      `<span class="${tone(c.avg)}">${sign(c.avg,1)}%</span> <small>${share(c.win/100)} win · n ${c.n} · ${c.weeks} wk${c.recentN>=10?` · recent ${sign(c.recentAvg,1)}%`:''}</small>`;
    const keys=Object.keys(Lab.SETUPS);
    const matrix=table(['Sector strength',...keys.map(k=>escape(Lab.SETUPS[k]))],
      ['Strong','Middle','Weak'].map(t=>[`<b>${t}</b>`,...keys.map(k=>cell(res.tiers[t][k]))]).concat([['<b>All sectors</b>',...keys.map(k=>cell(res.all[k]))]]));
    const strong=res.tiers.Strong,weak=res.tiers.Weak;
    const gaps=keys.filter(k=>strong[k].n>=30&&weak[k].n>=30).map(k=>{
      const d=strong[k].avg-weak[k].avg,se=Math.hypot(strong[k].se,weak[k].se);
      return {k,d,clear:Math.abs(d)>1.96*se};
    }).sort((a,b)=>b.d-a.d)[0];
    const head=!gaps?call('Too few setups per tier','Some sector tiers have fewer than 30 trades. Read the table with care.')
      :!gaps.clear?call('Sector strength made no clear difference',`The largest gap was ${escape(Lab.SETUPS[gaps.k])}: ${sign(strong[gaps.k].avg,1)}% from strong sectors against ${sign(weak[gaps.k].avg,1)}% from weak, but that is within the noise of the sample.`)
      :call(gaps.d>0?'Strong sectors paid more for '+escape(Lab.SETUPS[gaps.k]):'Strong sectors paid less for '+escape(Lab.SETUPS[gaps.k]),
        `${sign(strong[gaps.k].avg,1)}% from strong sectors against ${sign(weak[gaps.k].avg,1)}% from weak over ${res.horizon} sessions, a gap larger than sampling noise.`);
    const rows=res.groups.slice(0,14).map(g=>[escape(g.g),g.n,g.best?escape(Lab.SETUPS[g.best]):'—',...keys.map(k=>cell(g.cells[k]))]);
    return `${head}
      <div class="sw-metrics"><div class="sw-metric"><small>Completed setups</small><strong>${res.total}</strong></div>
      <div class="sw-metric"><small>Hold</small><strong>${res.horizon} sessions</strong></div>
      <div class="sw-metric"><small>Recent period from</small><strong>${escape(res.recentFrom)}</strong></div></div>
      <h3>Setup return by sector strength</h3>${matrix}
      <h3>Industries with at least 20 setups</h3>${rows.length?table(['Industry','Setups','Best (n ≥ 15)',...keys.map(k=>escape(Lab.SETUPS[k]))],rows):'<p>No industry has enough setups.</p>'}
      ${note(`Entry at the next open, exit at the close of session ${res.horizon}, net of ${Lab.FEE}% drag. Sector strength is the industry’s median 1-month return ranked on the signal date: top third strong, bottom third weak, needs six industries with three stocks each. “Recent” is the latest third of dates. Uses today’s surviving stocks.`)}`;
  }

  // The built-in demo has too few stocks for any statistics, so Edge Lab shows its own labelled sample:
  // 168 random-walk stocks in 12 industries, 700 sessions ending on `latest`. Not market data.
  function sample(latest){
    let seed=4242;const rnd=()=>(seed=(seed*1664525+1013904223)%4294967296)/4294967296;
    const days=[];for(let d=new Date(latest+'T00:00:00Z');days.length<700;d.setUTCDate(d.getUTCDate()-1))if(![0,6].includes(d.getUTCDay()))days.unshift(d.toISOString().slice(0,10));
    return Array.from({length:168},(_,k)=>{
      let c=80+rnd()*300;const g='Sample industry '+(k%12+1);
      const a=days.map(d=>{
        const o=c*(1+(rnd()-.5)*.01);c=Math.max(5,o*(1+(rnd()-.485)*.03));
        return [d,o,Math.max(o,c)*(1+rnd()*.012),Math.min(o,c)*(1-rnd()*.012),c,Math.round(4e5*(.4+rnd()*1.6))];
      });
      return {s:'SAMPLE'+(k+1),g,a};
    });
  }
  function btEquitySVG(curve, initCap){
    if(!curve||curve.length<2)return '';
    const W=920,H=232,pl=68,pr=18,pt=18,midGap=22,eqH=122,ddH=50,iw=W-pl-pr;
    const vals=curve.map(c=>c.eq),lo=Math.min(initCap,...vals),hi=Math.max(initCap,...vals);
    const span=hi-lo||initCap*.05;
    let peak=initCap;
    const dds=vals.map(v=>{if(v>peak)peak=v;return peak>0?(v/peak-1)*100:0;});
    const minDd=Math.min(-1,...dds);
    const x=i=>pl+(i/(curve.length-1))*iw;
    const yEq=v=>pt+eqH-((v-lo)/span)*eqH;
    const ddTop=pt+eqH+midGap;
    const yDd=d=>ddTop+((0-d)/Math.abs(minDd))*ddH;
    const eqPts=curve.map((c,i)=>(i?'L':'M')+x(i).toFixed(1)+','+yEq(c.eq).toFixed(1)).join(' ');
    const eqArea=eqPts+' L'+x(curve.length-1).toFixed(1)+','+(pt+eqH)+' L'+pl+','+(pt+eqH)+' Z';
    const ddLine=dds.map((d,i)=>(i?'L':'M')+x(i).toFixed(1)+','+yDd(d).toFixed(1)).join(' ');
    const ddArea='M'+pl+','+ddTop+' '+dds.map((d,i)=>'L'+x(i).toFixed(1)+','+yDd(d).toFixed(1)).join(' ')+' L'+x(dds.length-1).toFixed(1)+','+ddTop+' Z';
    const up=curve.at(-1).eq>=initCap,col=up?'#10b981':'#f43f5e';
    const by=yEq(initCap).toFixed(1);
    const midV=(hi+lo)/2;
    const yMid=yEq(midV).toFixed(1);
    const gid='bcEqGrad'+Math.round(initCap%997);
    return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;border:1px solid var(--bc-line,var(--edge,var(--line)));border-radius:8px;background:var(--bc-bg,var(--pad,var(--bg)));margin:8px 0 12px" role="img" aria-label="Backtest equity curve and underwater drawdown">
      <defs>
        <linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${col}" stop-opacity="0.16"/>
          <stop offset="100%" stop-color="${col}" stop-opacity="0.0"/>
        </linearGradient>
      </defs>
      <line x1="${pl}" y1="${pt}" x2="${W-pr}" y2="${pt}" stroke="var(--bc-line,var(--edge))" stroke-opacity="0.5"/>
      <line x1="${pl}" y1="${yMid}" x2="${W-pr}" y2="${yMid}" stroke="var(--bc-line,var(--edge))" stroke-opacity="0.45"/>
      <line x1="${pl}" y1="${pt+eqH}" x2="${W-pr}" y2="${pt+eqH}" stroke="var(--bc-line,var(--edge))" stroke-opacity="0.6"/>
      <line x1="${pl}" y1="${by}" x2="${W-pr}" y2="${by}" stroke="var(--bc-muted,var(--faint))" stroke-dasharray="3,3" opacity=".65"/>
      <path d="${eqArea}" fill="url(#${gid})" stroke="none"/>
      <path d="${eqPts}" fill="none" stroke="${col}" stroke-width="1.8" stroke-linejoin="round"/>
      <text x="${pl-8}" y="${pt+4}" text-anchor="end" font-size="9.5" font-family="JetBrains Mono,ui-monospace,monospace" fill="var(--bc-muted,var(--faint))">₹${Math.round(hi).toLocaleString('en-IN')}</text>
      <text x="${pl-8}" y="${(+yMid+3).toFixed(1)}" text-anchor="end" font-size="9.5" font-family="JetBrains Mono,ui-monospace,monospace" fill="var(--bc-muted,var(--faint))">₹${Math.round(midV).toLocaleString('en-IN')}</text>
      <text x="${pl-8}" y="${pt+eqH+2}" text-anchor="end" font-size="9.5" font-family="JetBrains Mono,ui-monospace,monospace" fill="var(--bc-muted,var(--faint))">₹${Math.round(lo).toLocaleString('en-IN')}</text>
      <text x="${pl}" y="${pt-6}" font-size="9.5" font-weight="650" letter-spacing="0.05em" fill="var(--bc-ink-2,var(--faint))">EQUITY CURVE</text>
      <line x1="${pl}" y1="${ddTop}" x2="${W-pr}" y2="${ddTop}" stroke="var(--bc-line,var(--edge))"/>
      <path d="${ddArea}" fill="#f43f5e" fill-opacity="0.18" stroke="none"/>
      <path d="${ddLine}" fill="none" stroke="#f43f5e" stroke-width="1.25" stroke-linejoin="round"/>
      <text x="${pl}" y="${ddTop-5}" font-size="9" font-weight="650" letter-spacing="0.05em" fill="var(--bc-ink-2,var(--faint))">DRAWDOWN (%)</text>
      <text x="${pl-8}" y="${ddTop+8}" text-anchor="end" font-size="9" font-family="JetBrains Mono,ui-monospace,monospace" fill="var(--bc-muted,var(--faint))">0.0%</text>
      <text x="${pl-8}" y="${ddTop+ddH+2}" text-anchor="end" font-size="9.5" font-family="JetBrains Mono,ui-monospace,monospace" fill="#f43f5e">${minDd.toFixed(1)}%</text>
      <text x="${pl}" y="${H-5}" font-size="9.5" font-family="JetBrains Mono,ui-monospace,monospace" fill="var(--bc-muted,var(--faint))">${escape(curve[0].d)}</text>
      <text x="${W-pr}" y="${H-5}" text-anchor="end" font-size="9.5" font-family="JetBrains Mono,ui-monospace,monospace" fill="var(--bc-muted,var(--faint))">${escape(curve.at(-1).d)}</text>
    </svg>`;
  }

  function renderBacktest(res,cfg,symList,btLib){
    const controls=`<div class="sw-fields bt-fields">
      <label class="bt-span2">Strategy<select id="btStrat">${Object.entries(btLib.STRATEGIES).map(([k,v])=>`<option value="${k}" ${k===cfg.strategy?'selected':''}>${escape(v)}</option>`).join('')}</select></label>
      <label>Universe<select id="btScope"><option value="single" ${cfg.scope==='single'?'selected':''}>Selected (${escape(symList.active||'—')})</option><option value="universe" ${cfg.scope==='universe'?'selected':''}>Sample (${Math.min(120,symList.count)} of ${symList.count})</option></select></label>
      <label>Period<select id="btPeriod">${[[252,'1 Year'],[504,'2 Years'],[756,'3 Years'],[0,'All loaded']].map(([v,t])=>`<option value="${v}" ${+cfg.periodDays===v?'selected':''}>${t}</option>`).join('')}</select></label>
      <label class="bt-span2">Entry<select id="btEntry"><option value="next_open" ${cfg.entryMode==='next_open'?'selected':''}>Next open (no look-ahead)</option><option value="signal_close" ${cfg.entryMode==='signal_close'?'selected':''}>Signal close (optimistic)</option></select></label>
      <label>Exit<select id="btExit"><option value="sma20" ${cfg.exitMode==='sma20'?'selected':''}>Close &lt; SMA20</option><option value="sma50" ${cfg.exitMode==='sma50'?'selected':''}>Close &lt; SMA50</option><option value="time" ${cfg.exitMode==='time'?'selected':''}>Max hold only</option></select></label>
      <label>Stop-loss %<input type="number" id="btStop" min="0" max="35" step="0.5" value="${cfg.stopPct}"></label>
      <label>Target (R)<input type="number" id="btTgt" min="0" max="15" step="0.5" value="${cfg.targetR}"></label>
      <label>Max hold<input type="number" id="btHold" min="5" max="250" value="${cfg.maxHold}"></label>
      <label>Capital (₹)<input type="number" id="btCap" min="10000" step="10000" value="${cfg.initialCapital}"></label>
      <label>Size %<input type="number" id="btSize" min="0.5" max="100" step="0.5" value="${cfg.sizeVal}"></label>
    </div><div class="bt-run-row">
      <label class="bt-inline-num">Cost bps<input type="number" id="btCost" min="0" max="150" value="${cfg.costBps}"></label>
      <label class="bt-inline-num">Slip bps<input type="number" id="btSlip" min="0" max="100" value="${cfg.slipBps}"></label>
      <button type="button" class="sw-primary" id="btRunBtn">Run Backtest</button>
      <span class="bt-run-hint">Strict causal fills · next-session open · conservative stop-first ordering</span>
    </div>`;
    if(!res||!res.ok) return controls + call('Ready to test',escape(res?.reason||'Choose parameters and click Run Backtest.'));
    const warn=res.entryMode==='signal_close'?call('Look-ahead caution','Signal-close entry assumes exact close fills when the signal fires. Switch to Next open for realistic execution.'):'';
    const kpis=`<div class="sw-metrics">
      <div class="sw-metric"><small>Net Return</small><strong class="${tone(res.netReturnPct)}">${sign(res.netReturnPct,1)}%</strong></div>
      <div class="sw-metric"><small>Max Drawdown</small><strong class="sw-down">${num(res.maxDdPct,1)}%</strong></div>
      <div class="sw-metric"><small>Trades (W / L)</small><strong>${res.totalTrades} (${res.wins}/${res.losses})</strong></div>
      <div class="sw-metric"><small>Win Rate</small><strong>${pct(res.winRatePct,1)}</strong></div>
      <div class="sw-metric"><small>Profit Factor</small><strong>${Number.isFinite(res.profitFactor)?num(res.profitFactor,2):'∞'}</strong></div>
      <div class="sw-metric"><small>Avg Win / Loss</small><strong>${sign(res.avgWinPct,1)}% / ${num(res.avgLossPct,1)}%</strong></div>
      <div class="sw-metric"><small>Risk / Reward</small><strong>${Number.isFinite(res.rr)?num(res.rr,2):'∞'}</strong></div>
      <div class="sw-metric"><small>Final Equity</small><strong>₹${Math.round(res.finalEquity).toLocaleString('en-IN')}</strong></div>
    </div>`;
    const eqSvg=btEquitySVG(res.equityCurve,res.initialCapital);
    const tRows=res.trades.slice(-60).reverse().map(t=>[
      escape(t.symbol),escape(t.entryDate),escape(t.exitDate),t.qty,num(t.entryPx,2),num(t.exitPx,2),
      `<span class="${tone(t.pnl)}">₹${Math.round(t.pnl).toLocaleString('en-IN')} (${sign(t.retPct,1)}%)</span>`,
      Number.isFinite(t.rMult)?sign(t.rMult,2)+'R':'—',escape(t.reason)
    ]);
    return `${controls}${warn}${kpis}${eqSvg}
      <h3>Trade History (${res.trades.length} total${res.trades.length>60?' · latest 60 shown':''})</h3>
      ${tRows.length?table(['Symbol','Entry','Exit','Qty','Entry ₹','Exit ₹','Net P&L','R','Reason'],tRows):'<p>No trades triggered inside this period.</p>'}
      ${note(`${escape(res.strategyLabel)} · ${escape(res.startDate)} → ${escape(res.endDate)} (${res.barsCount} sessions, ${res.universeCount} symbol(s); universe runs cap at first 120 symbols). Conservative rules: signal at t close → next-open fill, stop beats target on same bar, gaps fill at open, costs + slippage deducted each side. Uses currently loaded stocks (survivorship bias applies — see server-side ALPHA Lab for survivorship-free 2013–2023 evidence).`)}`;
  }

  const api={renderFalse,renderOptimise,renderSector,renderBacktest,sample};
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(typeof document==='undefined'||!document.getElementById('labBtn'))return;

  // ---- page wiring ----
  const dialog=document.createElement('dialog');
  dialog.className='sw sw-dialog';dialog.setAttribute('aria-labelledby','labTitle');document.body.append(dialog);
  dialog.addEventListener('close',()=>{if(!dialog.open)dialog.replaceChildren()});
  const tabs=[['backtest','Backtester (5 strategies)'],['false','False breakouts'],['optimise','Entry · stop · exit'],['sector','Sector × setup']];
  let current='backtest',token=0,cache={key:'',universe:null,events:null,model:null,optimise:null,sector:null,btRes:null};
  const btCfg={strategy:'ma_trend',scope:'universe',periodDays:504,entryMode:'next_open',exitMode:'sma20',stopPct:7,targetR:0,maxHold:60,initialCapital:500000,sizeMode:'fixed_pct',sizeVal:12.5,costBps:15,slipBps:10};
  function universe(){
    const rows=metrics.filter(x=>x.quality&&!x.stale&&data[x.symbol]?.length>=130);
    const latest=rows.reduce((d,x)=>x.date>d?x.date:d,'')||new Date().toISOString().slice(0,10);
    const key=mode+'|'+latest+'|'+rows.length;
    if(cache.key!==key){
      const list=mode==='demo'?sample(latest):rows.map(x=>({s:x.symbol,g:x.industry||'',a:data[x.symbol].slice(-800)}));
      cache={key,universe:list,events:null,model:null,optimise:null,sector:null,btRes:null,latest:list[0]?.a.at(-1)?.[0]||latest};
    }
    return cache;
  }
  const frame=body=>`<div class="sw-head"><h2 id="labTitle">Edge Lab</h2><button id="labClose">Close ×</button></div>
    <div class="sw-main"><div class="lab-tabs" role="tablist">${tabs.map(([k,name])=>`<button role="tab" aria-pressed="${k===current}" data-lab="${k}">${name}</button>`).join('')}</div>
    <div id="labBody" aria-live="polite">${body}</div></div>`;
  function paint(body){
    dialog.innerHTML=frame(body);
    $('labClose').onclick=()=>dialog.close();
    dialog.querySelectorAll('[data-lab]').forEach(b=>b.onclick=()=>{current=b.dataset.lab;open()});
    const runBtn=$('btRunBtn');
    if(runBtn&&typeof EdgeBT!=='undefined'){
      runBtn.onclick=()=>{
        Object.assign(btCfg,{
          strategy:$('btStrat').value,scope:$('btScope').value,periodDays:+$('btPeriod').value,
          entryMode:$('btEntry').value,exitMode:$('btExit').value,stopPct:+$('btStop').value,
          targetR:+$('btTgt').value,maxHold:+$('btHold').value,initialCapital:+$('btCap').value,
          sizeVal:+$('btSize').value,costBps:+$('btCost').value,slipBps:+$('btSlip').value,
        });
        const u=universe(),activeSym=typeof selected!=='undefined'?selected:'';
        const sub=btCfg.scope==='single'?u.universe.filter(x=>x.s===activeSym):(u.universe.slice(0,120));
        cache.btRes=sub.length?EdgeBT.run(sub,btCfg):{ok:false,reason:'Selected symbol lacks 130+ bars in loaded universe.'};
        open();
      };
    }
  }
  const later=()=>new Promise(r=>setTimeout(r,30));
  async function open(){
    const mine=++token,u=universe();
    paint('<p>Running on '+u.universe.length+' loaded stocks…</p>');
    if(!dialog.open)dialog.showModal();
    if(u.universe.length<20&&current!=='backtest'){paint(call('Load more prices first','Edge Lab needs at least 20 stocks with 130 sessions of history. Choose Sync, then try again.'));return}
    await later();
    try{
      if(current==='backtest'){
        if(typeof EdgeBT==='undefined'){paint(call('Module unavailable','EdgeBT backtester failed to load.'));return;}
        const activeSym=typeof selected!=='undefined'?selected:'';
        if(!cache.btRes){
          const sub=btCfg.scope==='single'?u.universe.filter(x=>x.s===activeSym):u.universe.slice(0,120);
          cache.btRes=sub.length?EdgeBT.run(sub,btCfg):{ok:false,reason:'Select a stock with loaded bars or switch Universe to All loaded.'};
        }
        if(mine===token)paint((mode==='demo'?call('Sample data, not the market','Running on 168 generated stocks to demonstrate strategy mechanics. Sync real EOD prices for actual market results.'):'')+renderBacktest(cache.btRes,btCfg,{active:activeSym,count:u.universe.length},EdgeBT));
        return;
      }
      if(!u.events)u.events=Lab.breakouts(u.universe);
      let html;
      if(current==='false'){
        if(!u.model){u.model=Lab.trainFalseBreakout(u.events)}
        const today=u.events.filter(e=>e.d===u.latest).map(e=>Lab.riskFor(u.model,e)).filter(Boolean).sort((a,b)=>b.p-a.p).slice(0,12);
        let p9Html = '';
        if (window.BCFalseBreakout?.extractEvents && window.BCFalseBreakout?.validateOutOfSample) {
          if (!u.p9Events) u.p9Events = window.BCFalseBreakout.extractEvents(u.universe, {});
          if (!u.p9Val) u.p9Val = window.BCFalseBreakout.validateOutOfSample(u.p9Events);
          const v = u.p9Val;
          if (v?.ok) {
            const fRows = (v.factorRelationships || []).slice(0, 14).map(r => [
              escape(r.label), r.nTriggered, r.failureRateWhenPresentPct != null ? r.failureRateWhenPresentPct + '%' : '—',
              r.failureRateWhenAbsentPct != null ? r.failureRateWhenAbsentPct + '%' : '—',
              r.liftPp != null ? `<span class="${r.liftPp > 0 ? 'sw-down' : 'sw-up'}">${r.liftPp > 0 ? '+' : ''}${r.liftPp} pp</span>` : '—'
            ]);
            const calRows = (v.calibration || []).map(c => [escape(c.bin), c.n, c.avgPredictedPct + '%', c.actualFailurePct + '%']);
            const regRows = (v.byRegime || []).map(g => [escape(g.regime), g.n, g.actualFailRatePct + '%', g.modelAuc ?? '—', g.baselineAuc ?? '—']);
            p9Html = `<div style="margin-top:16px;padding-top:12px;border-top:1px solid var(--bc-line,var(--edge))">
              <h3>Phase 9: 14-Factor Out-of-Sample False Breakout Benchmark Gate</h3>
              <p><strong>${v.productionEnabled ? 'PRODUCTION ACTIVE' : 'ML MODEL EXCLUDED'}</strong> — ${escape(v.verdict)}</p>
              <div class="sw-metrics">
                <div class="sw-metric"><small>Train / Test Split</small><strong>${v.trainN} / ${v.testN}</strong><span>${escape(v.trainPeriod)} | ${escape(v.testPeriod)}</span></div>
                <div class="sw-metric"><small>Model vs Baseline AUC</small><strong>${v.aucModel ?? '—'} vs ${v.aucBaseline ?? '—'}</strong><span>Brier ${v.brierModel} vs ${v.brierBaseline}</span></div>
                <div class="sw-metric"><small>Precision / Recall</small><strong>${v.precision ?? '—'}% / ${v.recall ?? '—'}%</strong><span>FPR ${v.falsePositiveRate ?? '—'}%</span></div>
              </div>
              <h4>14 Risk Factors Historical Lift (Failure Rate Present vs Absent)</h4>
              ${table(['Risk Factor', 'n', 'Fail Rate (Flag)', 'Fail Rate (No Flag)', 'Lift'], fRows)}
              ${calRows.length ? `<h4>Out-of-Sample 5-Bin Calibration</h4>${table(['Predicted Quantile', 'n', 'Avg Predicted', 'Actual Fail Rate'], calRows)}` : ''}
              ${regRows.length ? `<h4>Performance by Market Regime (Test Split)</h4>${table(['Market Regime', 'n', 'Fail Rate', 'Model AUC', 'Baseline AUC'], regRows)}` : ''}
            </div>`;
          } else if (v?.verdict) {
            p9Html = call('Phase 9 14-Factor Gate', escape(v.verdict));
          }
        }
        html=renderFalse(u.model,today) + p9Html;
      }else if(current==='optimise'){
        if(!u.optimise)u.optimise=Lab.optimise(u.events);
        html=renderOptimise(u.optimise);
      }else{
        if(!u.sector)u.sector=Lab.sectorSetup(u.universe);
        html=renderSector(u.sector);
      }
      if(mine===token)paint((mode==='demo'?call('Sample data, not the market','The built-in demo has too few stocks, so Edge Lab is running on 168 randomly generated stocks to show how it works. Load real prices to study the market.'):'')+html);
    }catch(err){if(mine===token)paint(call('Could not finish',escape(err.message)))}
  }
  $('labBtn').onclick=open;
})();
