'use strict';
const assert=require('node:assert/strict');
const {studyTape,TradeStudy}=require('./insights.js');
const feeds=require('./feeds.js');
const date=i=>new Date(Date.UTC(2026,1,2)+i*86400000).toISOString().slice(0,10);
const prices=Array.from({length:270},(_,i)=>[date(i),100,101,99,100,1500000]);
const cross=260;
prices[cross]=[date(cross),101,105,100,103,2500000];
prices[cross+1]=[date(cross+1),104,106,102,102,2200000];
const example=(bars,s='TEST',group='Synthetic')=>({bars,s,group,rs:85,delta:10});
const rows=[example(prices),example(prices,'TWO'),example(prices,'THREE')];
let v=studyTape(rows,date(269),true);
assert.equal(v.breaks.length,3);
assert.deepEqual(v.breaks.map(b=>b.state),['Failed','Failed','Failed']);
assert.equal(v.breaks[0].pivot,101);
assert.equal(v.breaks[0].age,5);
assert.equal(v.breaks[0].failed,date(262));
assert.equal(v.rotation.length,1);
assert.equal(v.rotation[0].rank,1);
assert.equal(v.matrix[4].states['Mixed breadth'],undefined);
const held=prices.map((r,i)=>i>cross?[r[0],105,106,102,103,2500000]:r);
assert.equal(studyTape([example(held)],date(269)).breaks[0].state,'Held');
const missing=held.filter((_,i)=>i!==262);
assert.equal(studyTape([example(missing),example(prices,'OTHER')],date(269)).breaks.find(r=>r.s==='TEST').state,'Check');
const partial=prices.slice(0,262);
assert.equal(studyTape([example(partial)],date(261)).breaks[0].state,'Watching');
const altered=prices.map((r,i)=>i>cross? [r[0],700,800,690,780,2500000]:r);
assert.deepEqual(TradeStudy.replay(prices,260,50),TradeStudy.replay(altered,260,50));
const futures=Array.from({length:200},(_,i)=>[date(270+i),300,350,250,310,500000]);
const trimmed=studyTape([example([...prices,...futures])],date(269));
assert.deepEqual(trimmed.breaks,studyTape([example(prices)],date(269)).breaks);
assert.deepEqual(trimmed.matrix,studyTape([example(prices)],date(269)).matrix);
const p=TradeStudy.execution(prices,date(259),date(262),100,103);
assert.equal(p.capture,50);assert.equal(p.giveback,3);assert.equal(p.days,3);
assert.equal(TradeStudy.execution(prices,date(260),date(261),100,102).capture,null);
assert.equal(TradeStudy.execution(prices,date(260),date(260),100,102).capture,null);
assert.equal(TradeStudy.execution(prices,'2000-01-01',date(261),100,110),null);
const extended=[...prices,[date(270),100,120,99,110,3000000]];
v=studyTape([example(extended)],date(270));
const bucket=v.matrix[4].states['Limited sample'];
assert.equal(bucket.n,1);
assert(Math.abs(bucket.gain-100*(110/104-1))<1e-8);
const rising=prices.map(([d],i)=>[d,100+i,101+i,99+i,100+i,1e6]);
const falling=prices.map(([d],i)=>[d,600-i,601-i,599-i,600-i,1e6]);
const sample=a=>Array.from({length:35},(_,i)=>example(a,'SYM'+i));
const strong=studyTape(sample(rising),date(269));
assert.equal(strong.regimes.at(-1).state,'Broad strength');
assert.equal(studyTape(sample(falling),date(269)).regimes.at(-1).state,'Mixed breadth');
const mixed=rising.map((r,i)=>i<265?r:falling[i]);
assert.deepEqual(studyTape(sample(mixed),date(269)).regimes.at(-7),strong.regimes.at(-7));
assert.equal(studyTape(sample(mixed),date(269)).regimes.at(-1).state,'Weak breadth');
const test=(kind,rows)=>feeds.parse(kind,[feeds.specs[kind][1].split(','),...rows],'2026-12-17',1);
const a=test('announcements',[
  ['2026-12-17','TEST','Company update','New filing','https://nsearchives.nseindia.com/corporate/test.pdf'],
  ['2026-12-18','TEST','Future filing','',''],
  ['2026-12-14','TEST','Untrusted link','','https://www.nseindia.com.fake.example/test']
]);
assert.equal(a.count,2);assert.equal(a.bySymbol.get('TEST')[1].link,'');
assert(a.bySymbol.get('TEST')[0].link.endsWith('.pdf'));
{
  const day='2025-01-15',batch={date:day,generated:day+'T19:10+05:30',announcements:[
    {time:day+' 15:31:22',sym:'TEST',subj:'Transcript',text:'Earnings call',pdf:'https://nsearchives.nseindia.in/corporate/earning.pdf'},
    {time:day+' 15:31:22',sym:'TEST',subj:'Results',text:'Financial results',pdf:'https://malicious.invalid/news'},
    {time:'2025-01-16 15:00:00',sym:'TEST',subj:'Future',text:'Wrong date'}]};
  const extra=feeds.dailyFilings(batch,day,day);
  assert.equal(extra.count,2);
  assert.throws(()=>feeds.dailyFilings(batch,'2025-01-14',day));
  assert.throws(()=>feeds.dailyFilings({...batch,generated:'garbage'},day,day));
  const older={date:day,subject:'Transcript',text:'Earnings call',link:'https://nsearchives.nseindia.com/corporate/earning.pdf'};
  const joined=feeds.combined([older],[extra],'TEST');
  assert.equal(joined.length,2);assert.equal(joined[1].link,'');
  assert.equal(feeds.combined([],[extra],'OTHER').length,0);
  assert.equal(feeds.calls(feeds.combined([],[extra],'TEST'),[],[])[0].origin,'NSE via Fundamentals Desk');
}
assert.equal(test('pledge',[['TEST','2026-09-30','60','0','0']]).bySymbol.get('TEST')[0].pledged,0);
assert.equal(test('industry',[['TEST','Food']]).bySymbol.get('TEST')[0].name,'Food');
assert.equal(test('events',[['2026-12-24','TEST','ex','Split']]).bySymbol.get('TEST')[0].subject,'Ex-date');
assert.throws(()=>test('events',[['2026-12-24','TEST','invalid','Split']]));
assert.throws(()=>feeds.parse('industry',[['garbage']],date(269)));
const prior={...a,updated:'2026-12-17 13:00 IST'};
assert(!feeds.accept('announcements',prior,{...a,updated:'2026-12-14 13:00 IST'}));
assert(!feeds.accept('announcements',prior,{...prior,count:1}));
assert(feeds.accept('announcements',prior,{...prior,updated:'2026-12-17 14:00 IST'}));
// A generic analyst event is not a transcript, even when the subject
// mentions "Con. Call". Newer notices must not displace the document.
const notice={date:'2026-12-15',subject:'Analysts/Institutional Investor Meet/Con. Call Updates',text:'Meeting with investors',link:''};
const transcript={...notice,date:'2026-10-22',text:'Transcript of Q2 earnings conference call',link:'https://nsearchives.nseindia.com/corporate/call.pdf'};
const deck={...notice,date:'2026-11-07',text:'Investor presentation',link:'https://nsearchives.nseindia.com/deck.pdf'};
const snapshot=[[transcript.date,['earnings_call'],'Dated note',transcript.link,transcript.text]];
assert.equal(feeds.category(notice),'Call or meeting notice');
assert.equal(feeds.category({...notice,text:'Concall invite. The transcript will be published later.'}),'Call or meeting notice');
assert.equal(feeds.category(transcript),'Transcript');
assert.equal(feeds.category({...notice,text:'Link to audio recording'}),'Recording');
assert.equal(feeds.category(deck),'Presentation');
assert.equal(feeds.category({...notice,subject:'Annual General Meeting',text:'AGM transcript'}),'Other');
assert.equal(feeds.category({...notice,subject:'Quarterly financial results',text:''}),'Results');
assert.equal(feeds.category({...notice,subject:'Order win',text:''}),'Orders & expansion');
const batch=rows=>({bySymbol:new Map([['TEST',rows]])});
const stored=feeds.remember(new Map(),batch([notice,transcript,deck]),'2026-12-17');
assert.deepEqual(stored.get('TEST'),[deck,transcript]);
assert.deepEqual(feeds.remember(stored,batch([notice]),'2026-12-18'),stored);
assert.equal(feeds.remember(stored,batch([]),'2027-12-18').size,0);
const docs=feeds.calls([notice,transcript],stored.get('TEST'),snapshot);
assert.deepEqual(docs.map(r=>r.type),['Call or meeting notice','Presentation','Transcript']);
assert.equal(docs[2].origin,'NSE');assert.equal(docs[2].note,'Dated note');
assert.equal(feeds.calls([notice],[],snapshot)[1].origin,'Snapshot');
assert.equal(feeds.calls([],stored.get('TEST'),[])[1].origin,'Saved NSE filing');
assert.equal(feeds.calls([{...deck,link:'https://fake.nseindia.com/deck.pdf'}],[],[])[0].link,'');
assert.equal(feeds.calls([],[],[[transcript.date,['earnings_call'],'','https://www.bseindia.com.evil.invalid/',transcript.text]])[0].link,'');
console.log('Regime, replay isolation, rotations, failed and incomplete breaks, execution and research validation passed.');
const filings=require('./filing_data.js');
const filingUrl='https://nsearchives.nseindia.com/corporate/ixbrl/INTEGRATED_FILING_123_WEB.html';
const fixture={n:'Synthetic company',nat:'Consolidated',qe:'2026-09-30',filed:'10-Nov-2026 10:01:12',x:filingUrl,
  q:{s:'2026-07-01',e:'2026-09-30',rev:120,pat:12,eps:1.2,op:24},
  py:{s:'2025-07-01',e:'2025-09-30',rev:80,pat:8,eps:0.8},
  qs:['2025-12-31','2026-03-31','2026-06-30'].map(e=>({e,rev:100,pat:10,eps:1})),
  sh:100000000,ttm:{eps:4.2}};
const parse=o=>filings.quarter({...fixture,...o},'2026-12-17');
const parsed=parse({});
assert.equal(parsed.rows.length,5);assert.equal(parsed.rows[0].opMargin,20);
assert.equal(parsed.filed,'2026-11-10');
assert.equal(parse({filed:'12-Feb-2027'}),null);
assert.equal(parse({filed:'31-Nov-2026'}),null);
assert.equal(parse({x:filingUrl.replace('nseindia.com','nseindia.com.bad.invalid')}),null);
assert.equal(parse({q:{...fixture.q,s:'2026-04-01'}}),null);
assert.equal(parse({q:{...fixture.q,pat:null}}),null);
assert.equal(parse({nat:'Unknown'}),null);
assert.equal(parse({qs:[]}).eps,null);
assert.equal(parse({sh:700}).shares,null);
assert.equal(parse({ttm:{eps:400}}).eps,null);
assert.equal(parse({finco:true}).rows[0].opProfit,null);
assert(filings.prefer({mc:true,filed:'2026-12-13',rows:[{end:'2026-09-30'}]},parsed));
assert(!filings.prefer({mc:true,rows:[{end:'2026-12-31'}]},parsed));
assert(!filings.prefer(parsed,parse({nat:'Standalone'})));
assert(!filings.prefer(parsed,parse({filed:'09-Nov-2026'})));
assert.deepEqual(filings.quote(parsed,{close:42,date:'2026-12-17'}),{pe:10,cap:420,date:'2026-12-17'});
for(const input of [{stale:true},{unverifiedBridge:true},{date:'2026-10-31'},{date:'2027-09-30'}])
  assert.deepEqual(filings.quote(parsed,{close:42,date:'2026-12-17',...input}),{});
const h={sym:'TEST',qe:'2026-09-30',filed:'12-OCT-2026',promoter:30,public:70,fii:12,fii_chg:1,xbrl:filingUrl};
const holding=r=>filings.ownership('TEST',{...h,...r},h.qe,'2026-12-17');
assert.deepEqual(holding({}).values.fii,[12,1]);
assert.equal(holding({public:80}),null);assert.equal(holding({sym:'WRONG'}),null);
assert.equal(filings.profile({d:'<script>untrusted markup in text</script>'}),null);
const second='https://www.bseindia.com/other.pdf';
const grouped=feeds.calls([transcript],[],[[transcript.date,['earnings_call'],'Archived',second,'Transcript of conference call']]);
assert.equal(grouped.length,1);
assert.equal(grouped[0].link,transcript.link);assert.equal(grouped[0].related[0].link,second);
assert.equal(feeds.groupFilings([{...notice,type:'Notice'},{...notice,type:'Notice',text:'Distinct'}]).length,2);
console.log('Filing source, periods, holdings, estimates, fallback order and transcript grouping passed.');
const review=require('./call_insights.js');
const promise={metric:'growth',span:'quarter',end:'2026-09-30',basis:'Consolidated',low:45,high:52};
const who={date:'2026-08-01',period:'Q1 FY27'};
const evaluate=(goal={},actual=parsed,today='2026-12-01')=>review.check({...promise,...goal},who,actual,today);
assert.equal(evaluate().state,'Met');
assert.equal(evaluate({low:60,high:null}).state,'Below target');
assert.equal(evaluate({low:39,high:48}).state,'Above range');
assert.equal(evaluate({basis:'Standalone'}).state,'Different reporting basis');
assert.equal(evaluate({},parsed,'2026-09-10').state,'Pending');
assert.equal(evaluate({end:'2026-06-30'}),null);
assert.equal(evaluate({metric:'EBITDA'}),null);
assert.equal(evaluate({},{...parsed,automatic:false}).state,'Awaiting results');
assert.equal(evaluate({},{...parsed,rows:[{...parsed.rows[0],derived:true}]}).state,'No matching period');
assert.equal(evaluate({},{...parsed,rows:[parsed.rows[0]]}).state,'No comparable base');
assert.equal(evaluate({metric:'netMargin',low:9,high:11}).state,'Met');
assert.equal(review.notePath({...who,note:'summaries/../test - Q1 FY27.md'},'a'.repeat(40)),'');
assert.equal(review.secondary('# Q1 FY27 2026-08-01\n### Risks\n- Price pressure on exports',who)[0].topic,'risks');
assert.deepEqual(review.secondary('# Q2 FY27 2026-08-01\n### Risks\n- Price pressure on exports',who),[]);
console.log('Call evidence and exact-period target checks passed.');
