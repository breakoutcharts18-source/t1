import {generateKey,keys,unseal} from './lock.mjs';

const $ = id => document.getElementById(id);
const endpoint='https://raw.githubusercontent.com/breakoutcharts18-source/t1/paper-data/ledger.bin';
const set = (id,text) => { $(id).textContent=text; };
const notice = text => set('notice',text);
const fmt = new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',year:'numeric',
  hour:'2-digit',minute:'2-digit',timeZone:'Asia/Kolkata',hour12:false});
const stamp = value => fmt.format(new Date(value))+' IST';
const money = n => Number.isFinite(n) ? '₹'+n.toLocaleString('en-IN',{maximumFractionDigits:2}) : '—';
const pct = n => Number.isFinite(n) ? n.toFixed(2)+'%' : '—';
const sum = rows => rows.reduce((s,e)=>s+e.net,0);
let state, session, timer, epoch=0, generated=false;
function el(tag,parent,text,css) {
  const child = document.createElement(tag);
  if (text !== undefined) child.textContent=text;
  if (css) child.className=css;
  parent.append(child);
  return child;
}
function section(title,headers,rows,emptyText) {
  const host=$('tables');
  el('h3',host,title);
  if (!rows.length) { el('p',host,emptyText); return; }
  const scroll = el('div',host,undefined,'scroll');
  scroll.tabIndex=0;
  const table=el('table',scroll);
  table.setAttribute('aria-label',title);
  const tr=el('tr',el('thead',table));
  for (const name of headers) el('th',tr,name);
  const body=el('tbody',table);
  for (const row of rows) {
    const tr=el('tr',body);
    for (const cell of row) {
      const css=cell==='BUY'?'pos':cell==='SELL'?'neg':['unknown','queued','Unverified'].includes(cell)?'warn':'';
      el('td',tr,cell ?? '—',css);
    }
  }
}

function render() {
  const lab=$('lab').value;
  const match = p => !lab || p.lab===lab;
  const open=[...state.swing.open,...state.alpha.open].filter(match);
  const queue=lab==='Swing'?[]:state.alpha.pending;
  const events=state.events.filter(match);
  const exits=events.filter(e=>e.side==='SELL'&&!e.carry);
  const scored=exits.filter(e=>Number.isFinite(e.net));
  set('asof','Tracking since '+stamp(state.since)+' · Last saved '+stamp(state.updated||state.since));
  for (const area of ['stats','health','tables']) $(area).replaceChildren();
  for (const [title,value] of [['Open',open.length],['Queued',queue.length],['Closed',exits.length],
    ['Realised net',scored.length && scored.length===exits.length ? money(sum(scored)):'—']]) {
    const box=el('div',$('stats'),undefined,'stat');
    el('small',box,title);
    el('strong',box,value);
  }
  for (const k of ['swing','alpha']) {
    const day=state[k].date;
    const stale=day && Date.now()-Date.parse(day+'T15:30:00+05:30')>96*3600000;
    el('div',$('health'),[k==='swing'?'Swing':'ALPHA',day||'Awaiting data',state.status[k],stale?'Check publication date':''].filter(Boolean).join(' · '),stale?'warn':'');
  }
  const t=state.telegram;
  const delivery = [t.status,t.welcome && 'Pairing message '+t.welcome,t.sentAt && 'Last sent '+stamp(t.sentAt),
    t.retryAt && 'Retry after '+stamp(t.retryAt)].filter(Boolean).join(' · ');
  el('div',$('health'),'Telegram · '+delivery);
  set('pairState',delivery);
  if (t.chat && t.status === 'Paired') {
    const g=t.group;
    const groupInfo = [g?.title || 'Not linked',g?.topic && 'Topic '+g.topic,
      g?.blocked ? 'Posting blocked' : g && 'Confirmation '+g.welcome,
      g?.sentAt && 'Last sent '+stamp(g.sentAt),t.groupStatus,t.groupCheck].filter(Boolean).join(' · ');
    el('div',$('health'),'Telegram group · '+groupInfo);
    const screenStatus=dest=>{
      if (dest.screensEnabled===false) return 'Off';
      if (dest.blocked || t.groupCheck || dest.welcome!=='sent') return 'Paused';
      const last=dest.screens;
      return last?.checkedAt ? 'On · '+last.status+' · '+stamp(last.checkedAt) : 'On';
    };
    el('div',$('health'),'Intraday charts · Private '+screenStatus(t)+(g?' · Group '+screenStatus(g):''));
    const toggle=dest=>dest.screensEnabled===false?'/t1screenson':'/t1screensoff';
    el('div',$('health'),'To change chart alerts, send '+toggle(t)+' privately'+
      (g && t.username?' or '+toggle(g)+'@'+t.username+' in the linked group':'')+'. Paper alerts stay separate.','muted');
    if (g) el('div',$('health'),'To disconnect, send /t1unlink privately to your bot.','muted');
    if ((!g || g.blocked || g.welcome === 'unknown') && t.username) {
      const line=el('div',$('health'),undefined,'row');
      const cmd='/t1link@'+t.username;
      el('code',line,cmd);
      const button=el('button',line,'Copy group command');
      button.onclick=()=>copy(cmd,'Group command');
      el('div',$('health'),'Send this as yourself in one group to share future simulated BUY and SELL alerts. Quantities, P&L and past trades stay private.','muted');
    }
  }
  const today = new Date(Date.now()+330*60000).toISOString().slice(0,10);
  section('Open positions',['Stock','Lab','Opened','Qty','Entry','Stop','Last price','Source','Strategy'],
    open.map(r=>{
      const m=state.marks[r.symbol];
      const fresh=m && m.ms<=Date.now() && Date.now()-m.ms<=360000 && !r.unverified &&
        new Date(m.ms+330*60000).toISOString().slice(0,10)===today;
      return [r.symbol,r.lab,r.entryDate+(r.carry?' · carried':''),r.qty,money(r.entry),money(r.stop),
        money(fresh?m.price:r.mark),r.unverified?'Unverified':fresh?'Delayed · '+stamp(m.ms):'EOD · '+state[r.lab.toLowerCase()].date,r.setup];
    }),'No open positions in this view.');
  if (queue.length) section('Waiting for the next open',['Stock','Lab','Signal','Qty','Pivot','Stop','Setup'],
    queue.map(p=>[p.symbol,'ALPHA',p.signalDate,p.qty,money(p.pivot),money(p.stop),p.setup]));
  section('Trade history',['Date','Action','Stock','Lab','Qty','Price','Net','Reason / setup','Private chat','Group'],
    [...events].reverse().map(e=>[e.day,e.side,e.symbol,e.lab,e.qty,money(e.price),money(e.net),
      (e.reason||e.strategy)+(e.carry?' · carried':''),e.delivery,e.groupDelivery]),'New simulated buys and sells will appear here after confirmation.');
  const groups = new Map();
  for(const e of scored) {
    const key=JSON.stringify([e.lab,e.strategy,e.regime]);
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(e);
  }
  section('What worked by market regime',['Lab','Strategy','Entry context','Closed','Win rate','Net','Mean return'],
    [...groups.values()].map(g=>[g[0].lab,g[0].strategy,g[0].regime,g.length,pct(100*g.filter(e=>e.net>0).length/g.length),
      money(sum(g)),g.every(e=>Number.isFinite(e.netPct))?pct(g.reduce((n,e)=>n+e.netPct,0)/g.length):'—']),
    'Results appear after a new position closes. Swing uses the prior trend filter and ALPHA uses its signal-day market regime.');
}

function lock() {
  epoch++;
  clearTimeout(timer);
  state=session=null;
  generated=false;
  $('key').type='password';
  $('key').readOnly=false;
  $('key').value='';
  for (const id of ['asof','stats','tables','health','command','pairState']) set(id,'');
  for (const id of ['desk','lock','pairRow','copyKey','reveal']) $(id).hidden=true;
  $('gate').hidden=false;
  $('generate').disabled=true;
  $('lab').value='';
  notice('Locked. Enter your saved key to continue. Reload for a new setup.');
}
function idle() {
  clearTimeout(timer);
  timer=setTimeout(lock,600000);
}
for (const type of ['pointerdown','keydown','input','scroll']) window.addEventListener(type,idle,{passive:true});
window.addEventListener('pagehide',lock);
$('lock').onclick=lock;
$('lab').onchange=render;
function command(key,paired) {
  $('pairRow').hidden=!!paired;
  set('command',paired?'':key.command);
}

async function read() {
  const options = {credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(18000)};
  let response;
  try {
    response=await fetch(endpoint+'?r='+Date.now(),options);
    if (response.status>=500) throw Error('unavailable');
  } catch {
    // Some raw CDN error responses omit cross-origin headers.
    response=await fetch('https://api.github.com/repos/breakoutcharts18-source/t1/contents/ledger.bin?ref=paper-data',
      {...options,headers:{Accept:'application/vnd.github.raw+json'}});
  }
  if (response.status===404) return null;
  if (!response.ok) throw Error('network');
  return new Uint8Array(await response.arrayBuffer());
}

async function unlock() {
  const id=++epoch;
  notice('Checking encrypted history…');
  let online=false;
  try {
    const packet=await read();
    if (id!==epoch) return;
    online=true;
    const secret=$('key').value.trim();
    const key=session||await keys(secret);
    if (id!==epoch) return;
    if (!packet) {
      if (session) { notice('History temporarily unavailable. Showing previously loaded data.'); return; }
      showSetupKey(secret,key);
      notice('Key format accepted. No published history to verify it against yet. Copy your pairing command from step 3.');
      return;
    }
    const data=await unseal(packet,key.aes);
    if (id!==epoch) return;
    idle();
    state=data;
    session=key;
    command(key,state.telegram.chat);
    render();
    $('key').value='';
    $('key').type='password';
    $('generate').disabled=true;
    for (const name of ['gate','copyKey','reveal']) $(name).hidden=true;
    $('setup').open=!state.telegram.chat;
    $('desk').hidden=$('lock').hidden=false;
    notice('Unlocked on this device · Last checked '+stamp(Date.now()));
  } catch (error) {
    if (id!==epoch) return;
    if (error.message==='key') {
      notice('Enter the original 43-character T1 history key. The pairing command goes only to your Telegram bot.');
      return;
    }
    notice((online?'Cannot unlock. Verify the original key and encrypted file.':'Could not fetch history. Check your connection and try again.')+(state?' Showing previously loaded data.':''));
  }
}
$('key').onkeydown=e=>{if (e.key==='Enter') unlock();};
$('unlock').onclick=$('refresh').onclick=unlock;
$('generate').onclick=async()=>{
  if (generated || $('generate').disabled || state) return;
  generated=true;
  $('generate').disabled=true;
  const id=++epoch;
  const secret=generateKey();
  const key=await keys(secret);
  if (epoch!==id) return;
  showSetupKey(secret,key);
  notice('Key generated here. Save it before leaving. It clears after 10 minutes of inactivity.');
};
function showSetupKey(secret,key) {
  $('setup').open=true;
  $('generate').disabled=true;
  $('key').value=secret;
  $('key').readOnly=true;
  $('copyKey').hidden=$('reveal').hidden=$('lock').hidden=false;
  command(key,false);
  idle();
}
$('reveal').onclick=()=>{
  const hidden=$('key').type==='password';
  $('key').type=hidden?'text':'password';
  set('reveal',hidden?'Hide key':'Show key');
};
async function copy(value,kind) {
  try { await navigator.clipboard.writeText(value); notice(kind==='Group command'?'Copied. Send it only in your chosen group.':kind+' copied. Keep it private.'); }
  catch { notice('Clipboard unavailable. Select and copy the '+kind.toLowerCase()+' manually.'); }
}
$('copyKey').onclick=()=>copy($('key').value,'Key');
$('copyCommand').onclick=()=>copy($('command').textContent,'Pairing command');

async function start() {
  if (window.top!==window.self || !window.crypto?.subtle) {
    $('gate').hidden=$('setup').hidden=true;
    notice('Open this page directly over HTTPS in a modern browser.');
    return;
  }
  try {
    const packet=await read();
    if(epoch) return;
    if (packet) {
      notice('Encrypted history found. Use the original key.');
      set('keyHelp','This journal already exists. Keep the original key. Unlock above to check Telegram pairing.');
      $('generate').hidden=true;
    } else {
      $('generate').disabled=false;
      $('setup').open=true;
      notice('No published history yet. Set up once to start tracking.');
    }
  } catch { if(!epoch) notice('Could not check history. Reconnect and reload before setup.'); }
}
start();
