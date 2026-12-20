"""ALPHA-001. Historical diagnostic only. Never reads holdout outcomes."""
import random
import statistics
from quality import require


def events(con, p):
    look, width, hold, pool, slots = [p[k] for k in
        ('momentum_sessions','tight_sessions','hold_sessions','pool_size','slots')]
    require((look,width,hold,pool,slots)==(63,10,10,50,5),'Register a new protocol for new parameters')
    require(p['cutoff_exclusive']=='2024-01-01','Holdout locked')
    con.execute("""CREATE OR REPLACE TEMP TABLE calendar AS SELECT date d,row_number() OVER(ORDER BY date) n
          FROM (SELECT date FROM eq WHERE date>=DATE '2012-01-01' AND date<DATE '2024-01-01' GROUP BY date HAVING count(*)>=500)""")
    con.execute("""CREATE OR REPLACE TEMP TABLE signals AS
        SELECT d.d,d.n,e.d entry_date,x.d exit_date FROM calendar d
        JOIN (SELECT DISTINCT rebalance_date FROM membership) m ON d.d=m.rebalance_date
        JOIN calendar e ON e.n=d.n+1 JOIN calendar x ON x.n=d.n+10
        WHERE d.d>=?::DATE AND (d.d>=?::DATE OR x.d<?::DATE)""",
        [p['first_signal'],p['validation_start'],p['validation_start']])
    require(not con.sql('SELECT d FROM signals QUALIFY n-lag(n) OVER (ORDER BY n)<=10').fetchall(),
            'Overlapping monthly cohorts')
    # Rank before attaching a single execution row. No future eligibility test.
    con.execute("""CREATE OR REPLACE TEMP TABLE daily AS
       SELECT n,isin,symbol,adj_close c,open*adj_factor_cumulative o,
              high*adj_factor_cumulative h,low*adj_factor_cumulative l,high>low tradable
       FROM eq JOIN calendar ON date=d WHERE starts_with(isin,'INE')""")
    con.execute("""CREATE OR REPLACE TEMP TABLE selected AS
       WITH features AS (
         SELECT n,isin,symbol,tradable,c/lag(c,63) OVER w-1 momentum,n-lag(n,63) OVER w elapsed,
            max(h) OVER recent/min(l) OVER recent-1 span FROM daily
         WINDOW w AS (PARTITION BY isin ORDER BY n),
            recent AS (PARTITION BY isin ORDER BY n ROWS BETWEEN 9 PRECEDING AND CURRENT ROW)
       ), candidates AS (
         SELECT s.*,f.isin,f.momentum,f.span FROM features f JOIN signals s USING(n)
         JOIN membership m ON s.d=m.rebalance_date AND m.isin=f.isin AND m.symbol=f.symbol
         WHERE f.elapsed=63 AND f.tradable AND f.momentum>0
         QUALIFY row_number() OVER(PARTITION BY d ORDER BY momentum DESC,f.isin)<=50
       ), paired AS (
         SELECT *,span<=? tight,count(*) FILTER(WHERE span<=?) OVER(PARTITION BY d) k FROM candidates
       )
       SELECT *, 'tight' sleeve FROM paired WHERE tight
         QUALIFY row_number() OVER(PARTITION BY d ORDER BY momentum DESC,isin)<=5
       UNION ALL
       SELECT *, 'control' sleeve FROM paired
         QUALIFY row_number() OVER(PARTITION BY d ORDER BY momentum DESC,isin)<=least(k,5)""",
        [p['max_range']]*2)
    return con.sql("""SELECT s.d, t.sleeve, t.isin, e.o, x.c, e.tradable, x.tradable
       FROM signals s LEFT JOIN selected t ON t.d=s.d
       LEFT JOIN daily e ON e.n=t.n+1 AND e.isin=t.isin
       LEFT JOIN daily x ON x.n=t.n+10 AND x.isin=t.isin
       ORDER BY s.d,t.sleeve,t.isin""").fetchall()


def payoff(entry,exit_price,can_enter,can_exit,bps):
    fee=bps/10000
    if not can_enter:
        return 0.,0.,'missed'
    if not can_exit:
        return -1.,0.,'unresolved'
    net=exit_price/entry*(1-fee)/(1+fee)-1
    return net,net,'filled'


def interval(values):
    rng=random.Random(1729)
    n=len(values)
    means=[]
    for _ in range(2000):
        sample=[]
        while len(sample)<n:
            start=rng.randrange(n)
            sample.extend(values[(start+i)%n] for i in range(6))
        means.append(statistics.mean(sample[:n]))
    means.sort()
    return [means[49],means[1949]]


def summarize(rows, bps, slots):
    cohorts={}
    counts={s:dict(filled=0,missed=0,unresolved=0) for s in ['control','tight']}
    for d,s,key,entry,exit_price,buy,sell in rows:
        month=cohorts.setdefault(d,dict(tight=[],control=[]))
        if s:
            lo,hi,state=payoff(entry,exit_price,buy,sell,bps)
            counts[s][state]+=1
            month[s].append((lo/slots,hi/slots))
    require(len(cohorts)>=6,'Insufficient periods')
    require(all(len(m['tight'])==len(m['control'])<=slots for m in cohorts.values()),'Unmatched baskets')
    def returns(s,side):
        return [sum(v[side] for v in cohorts[d][s]) for d in sorted(cohorts)]
    tight,control=returns('tight',0),returns('control',1)
    paired=[a-b for a,b in zip(tight,control)]
    ci=interval(paired)
    active=sum(bool(m['tight']) for m in cohorts.values())
    eligible=active>=36 and not any(k['unresolved'] for k in counts.values())
    return dict(bps_per_side=bps,months=len(cohorts),active=active,counts=counts,
        tight_mean=statistics.mean(tight),control_mean=statistics.mean(control),
        difference=statistics.mean(paired),paired95=ci,
        decision='insufficient' if not eligible else
        'replicate' if min(ci[0],statistics.mean(tight))>0 else 'reject')


def study(con,p):
    rows=events(con,p)
    results={}
    for group in ['discovery','later']:
        data=[r for r in rows if (str(r[0])<p['validation_start'])==(group=='discovery')]
        results[group]=[summarize(data,b,p['slots']) for b in p['side_cost_bps']]
    return results
