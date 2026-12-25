import sys
from datetime import date, timedelta
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from smc import enrich_smc

def bars_with_gap():
    out=[]
    day=date(2025,1,1)
    close=100.0
    for i in range(230):
        close+=0.35
        opn=close-0.15
        high=close+0.5
        low=close-0.5
        if i==210:
            close=out[-1][4]-5.0
            opn=close+0.1
            low=close-0.4
            high=opn+0.3
        elif i==220:
            close=out[-1][4]+3.0
            opn=close-0.1
            low=out[-3][2]+1.0
            high=close+0.4
        elif i>220:
            close=out[-1][4]+0.2
            opn=close-0.1
            low=close-0.3
            high=close+0.3
        out.append(((day+timedelta(days=i)).isoformat(),opn,high,low,close,100000.0))
    return out

def run():
    rows=bars_with_gap()
    result=enrich_smc(rows)
    assert result["bias"]=="BULLISH",result
    assert result["trend_alignment"]==2,result
    assert result["fvg"] and result["fvg"]["type"]=="bullish",result
    assert result["fvg"]["status"]=="active",result
    assert result["fvg"]["age_sessions"]==8,result
    assert result["liquidity"] is not None,result
    assert result["liquidity"]["confirmation_bars"]==5
    assert enrich_smc([])["bias"]=="UNAVAILABLE"
    try: enrich_smc(rows,swing_length=0)
    except ValueError: pass
    else: raise AssertionError("invalid swing length must be rejected")
    short=rows[:-5]+[("2099-01-01",1000,2000,999,1500,1)]
    tail=enrich_smc(short)
    assert tail["liquidity"] is None or tail["liquidity"]["confirmed_swing_high"]!=2000
    print("Causal SMC FVG, mitigation, trend and confirmed-swing tests passed.")

if __name__=="__main__":
    run()
