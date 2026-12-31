// Separate from the portfolio books. The workflow supplies a runner-local
// subset of the scan with the same aggregated bars that confirmed the signal.
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import E from '../intraday_engine.js';
const rules=createRequire(import.meta.url)('../../data/sebi-rules.json');
const names={bull:'R1 breakout',bear:'S1 breakdown',wave:'R1 waves'};
const positive=n=>Number.isFinite(n) && n>0 && n<1e9;
const fresh=(a,now)=>E.session(now)===a.date && E.status(a.date,a.t,a.width,now)==='Delayed';
const price=(v,dp=2)=>'₹'+v.toFixed(dp);
const site='https://breakoutcharts18-source.github.io/t1/#intraday';

function validFrame(bars,a,prev) {
  if (!Array.isArray(bars) || !bars.length || bars.length>24 ||
      bars.at(-1)?.t!==a.t || bars.at(-1)?.c!==a.c) return false;
  if (a.width===3 && (bars.at(-2)?.t!==a.t-3 || bars.at(-2)?.c!==prev)) return false;
  return bars.every((b,i)=>b && Number.isInteger(b.t) && b.t>=E.OPEN+a.width &&
    b.t>a.t-24*a.width && (b.t-E.OPEN)%a.width===0 && (!i || b.t>bars[i-1].t) &&
    positive(b.h) && E.validBar([b.o,b.h,b.l,b.c]));
}

export function matches(d,now) {
  const fetched=Date.parse(d?.fetchedAt), date=E.session(now);
  if (d?.date!==date || d.schema!==E.SCHEMA || !E.tradingDay(date,rules) ||
      !/^20\d\d-\d\d-\d\d$/.test(d.previous) || !Number.isFinite(E.midnight(d.previous)) ||
      d.previous>=date || !E.tradingDay(d.previous,rules) || E.nextSession(d.previous,rules)!==date ||
      !Number.isFinite(fetched) || fetched>now || now-fetched>=5*E.MIN ||
      !/^[a-f0-9]{24}$/i.test(d.version) || !Number.isInteger(d.universe) || d.universe>500 ||
      !d.levels || !d.rows || Object.keys(d.rows).length>d.universe) return [];
  const list=[];
  for (const symbol of Object.keys(d.rows).sort()) {
    const row=d.rows[symbol], r=d.levels[symbol];
    if (!E.validSymbol(symbol) || !positive(row?.open) || !r ||
        !['h','l','c','r1','s1','h4','l4','weekH4','daySum','weekSum'].every(k=>positive(r[k])) ||
        r.l>r.c || r.h<r.c || r.s1>r.r1 || Math.abs(row.open/r.c-1)>.35) continue;
    for (const [mode,name] of Object.entries(names)) {
      const width=mode==='wave'?3:5, hit=row[mode], last=row[width===3?'three':'five'];
      if (!hit || !last || hit.first!==hit.t || hit.t!==last.t || hit.c!==last.c ||
          !positive(hit.c) || (width===3 && hit.prev!==last.prev) ||
          !E.checks(mode,r,row.open,hit).every(([,ok])=>ok)) continue;
      const down=mode==='bear';
      const a={key:symbol+'|'+mode,date,symbol,mode,name,width,t:hit.t,c:hit.c,
        level:down?r.s1:r.r1,cam:down?r.l4:r.h4,clock:E.hhmm(hit.t),
        closeAt:E.midnight(date)+hit.t*E.MIN};
      const bars=row.frames?.[mode];
      if (!fresh(a,now) || !fresh(a,fetched) || !validFrame(bars,a,hit.prev)) continue;
      // No provider strings, private account fields or arbitrary notes go to the renderer.
      a.bars=bars.map(({t,o,h,l,c})=>({t,o,h,l,c}));
      list.push(a);
    }
  }
  return list;
}

export function caption(list,now,limit=1024) {
  const header='T1  ·  SCREEN ALERT  ·  '+list[0].date+'\nDelayed NSE cash  ·  IST  ·  Signal only';
  const lines=list.map(a=>{
    const bear=a.mode==='bear', age=Math.max(0,Math.floor((now-a.closeAt)/1000));
    const lag=age<60?age+'s':Math.floor(age/60)+'m '+age%60+'s';
    const dp=price(a.c)===price(a.level)?4:2;
    return '\n\n'+a.symbol+'  '+(bear?'↓ ':'↑ ')+a.name+' · '+a.width+'m\n'+
      a.clock+' · '+lag+' old · Close '+price(a.c,dp)+' · '+(bear?'S1 ':'R1 ')+price(a.level,dp);
  });
  let text=header;
  for (const [i,line] of lines.entries()) {
    const tail='\n\n+'+(lines.length-i)+' more matches · '+site;
    if (text.length+line.length+tail.length>limit) return text+tail;
    text+=line;
  }
  return text;
}

// One photo or one Telegram album. On busy scans, stack up to four charts
// per page. The caption links to the full T1 list if it cannot fit every row.
export function renderCharts(list) {
  const pages=[], shown=list.slice(0,40), perPage=Math.ceil(shown.length/10);
  for (let i=0;i<shown.length;i+=perPage) {
    const bytes=execFileSync('/usr/bin/python3',['-I',fileURLToPath(new URL('./screen_chart.py',import.meta.url))],{
      input:JSON.stringify(shown.slice(i,i+perPage)),env:{LANG:'C.UTF-8',PATH:'/usr/bin:/bin'},
      stdio:['pipe','pipe','pipe'],maxBuffer:4*1024*1024,timeout:4000
    });
    if (bytes.toString('hex',0,8)!=='89504e470d0a1a0a') throw Error('chart');
    pages.push(bytes);
  }
  return pages;
}

function outcome(res,chat,count) {
  if (res?.code) return 'rejected';
  const results=Array.isArray(res?.result)?res.result:[res?.result];
  return results.length===count && results.every(m=>m?.chat?.id===chat && m.message_id>0)?'sent':'unknown';
}

export async function notifyScreens(state,bot,save,alerts,clock=Date.now,render=renderCharts) {
  const t=state.telegram;
  if (!alerts.length || !bot.id || bot.id!==t.bot || t.status!=='Paired' ||
      !Number.isSafeInteger(t.chat) || t.chat<=0 || t.groupCheck) return;
  const dests=[t], g=t.group, date=alerts[0].date;
  if (g && Number.isSafeInteger(g.chat) && g.chat<0 && !g.blocked && g.day<=date &&
      (g.topic==null || (Number.isSafeInteger(g.topic) && g.topic>0))) dests.push(g);
  const cache=new Map();
  for (const dest of dests) {
    const now=clock();
    if (dest.screensEnabled===false || dest.welcome!=='sent' || dest.retryAt>now ||
        dest.screens?.retryAt>now || dest.screens?.date>date) continue;
    const book=dest.screens?.date===date?dest.screens:{date,seen:{}};
    const since=Math.max(t.pairedAt||0,dest.screensSince||0);
    let list=alerts.filter(a=>a.date===date && a.closeAt>=since && fresh(a,now) && !book.seen[a.key]);
    if (!list.length) continue;
    dest.screens=book;
    for (const a of list) book.seen[a.key]='unknown';
    book.status='unknown';
    book.checkedAt=new Date(now).toISOString();
    // A crash or lost Telegram response must never trigger a second post.
    await save(state);
    let photos=[];
    const key=list.map(a=>a.key).join(',');
    try {
      if (!cache.has(key)) cache.set(key,render(list));
      photos=cache.get(key);
    } catch { /* Keep the valid text signal if the renderer is unavailable. */ }
    const start=clock();
    const current=list.filter(a=>fresh(a,start));
    if (current.length!==list.length) {
      for (const a of list) if (!fresh(a,start)) book.seen[a.key]='expired';
      // Never send a chart for an expired row alongside the remaining ones.
      list=current;
      photos=[];
    }
    const target={chat_id:dest.chat,protect_content:true,...(dest.topic?{message_thread_id:dest.topic}:{})};
    let res, status='expired';
    if (photos.length) {
      res=await bot.post(photos.length===1?'sendPhoto':'sendMediaGroup',
        {...target,caption:caption(list,start)},photos);
      status=outcome(res,dest.chat,photos.length);
    }
    // A definite media rejection can mean the group only permits text.
    // A timeout might already have reached the chat, so never fall back on it.
    if (list.length && (!photos.length || [400,403].includes(res?.code))) {
      const at=clock();
      photos=[];
      if (list.every(a=>fresh(a,at))) {
        res=await bot.post('sendMessage',{...target,text:caption(list,at,3800),link_preview_options:{is_disabled:true}});
        status=outcome(res,dest.chat,1);
      } else status='expired';
    }
    for (const a of list) {
      if (status==='rejected') delete book.seen[a.key];
      else book.seen[a.key]=status;
    }
    book.status=status==='sent'?(photos.length?'Charts sent':'Text sent'):status;
    if (res?.retry) book.retryAt=clock()+res.retry*1000;
    else delete book.retryAt;
    await save(state);
  }
}
