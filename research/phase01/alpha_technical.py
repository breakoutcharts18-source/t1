"""As-of T1 v2.4 Technical Alpha screen. No Yahoo stand-in for NSE EQ or delivery."""
from common import CUTOFF, MARKET, digest, key, read, save
import audit
from execution import Summary, screen_window
import daily_picker
import reconcile


class AsOf:
    """Read-only directory view for the original picker. Hide future files by construction."""
    def __init__(self, files):
        self.files=files

    def __truediv__(self, name):
        if name=="bhav":
            return self
        if name=="meta":
            path = audit.action_file()
            return path.parent if path else MARKET/"meta"
        raise ValueError("Unexpected picker dependency")

    def is_dir(self):
        return True

    def iterdir(self):
        return iter(self.files)


def run(cache):
    refs=reconcile.copies()
    dates=sorted(d for d in refs if d<CUTOFF)
    ca=audit.action_file()
    if len(dates)<295 or ca is None:
        return dict(status="blocked",reason="Need at least 295 pre-cutoff full Bhavcopies and action catalogue",
                    available=len(dates),actions=ca is not None)
    # Fixed 10-session intervals, the last six observable cohorts. No tuning or post-cutoff outcomes.
    dates=dates[-345:]
    fingerprint=key([digest(ca),[digest(refs[d]) for d in dates]])
    path=cache/("technical-"+fingerprint+".json")
    if path.exists():
        return read(path)
    study=Summary()
    cohorts=[]
    for i in range(len(dates)-11,283,-10):
        window=dates[i-284:i+1]
        market=daily_picker.load_public_market(AsOf([refs[d] for d in window]))
        signal=dates[i]
        if (not market["ok"] or market["sessions"]!=window or market["bad_rows_skipped"]
                or not market["delivery_present"]):
            cohorts.append(dict(date=signal,status="incomplete inputs"))
            continue
        # The bundled analogue file uses outcomes through 2023. Never backfill it into 2023.
        # Use the picker's native empty-index path. Keep distinct from live and archival paper.
        result=daily_picker._compute_technicals(market,{})
        if not result["ok"]:
            cohorts.append(dict(date=signal,status="no usable universe"))
            continue
        picks=result["tech_picks"]
        cohort=dict(date=signal,status=result["tech_status"],selected=len(picks))
        cohorts.append(cohort)
        paths=[r["symbol"] for r in picks]
        # Reset markers and gaps are retained as unresolved, never backfilled.
        future=dates[i+1:i+11]
        tape=daily_picker.load_public_market(AsOf([refs[d] for d in [signal,*future]]))
        for sym in paths:
            a=tape["series"].get(sym,[])
            if ([b[0] for b in a]!=[signal,*future] or any(b[5]<=0 for b in a)
                    or tape["bad_rows_skipped"]):
                study.add({"status":"unresolved"})
            else:
                study.add(screen_window(a,0))
    report=dict(status="technical selector only, no analogue index",model=daily_picker.MODEL_VERSION,
                fingerprint=fingerprint,cohorts=cohorts,h10=study.report())
    save(path,report)
    return report
