"""Local fixtures only. Never depend on live archive availability in unit tests."""
import io
import datetime as dt
from unittest.mock import patch
import nse_health
import research

date=dt.date(2026,12,18)
data=b'SYMBOL, SERIES, DATE OF LISTING\nTEST, EQ, 20-Aug-2026\nTEST2, BE, 20-Aug-2026\nOLD, EQ, 14-Nov-2010\n'
assert research.listings(data,date,2)=={'TEST':'2026-08-20'}
with patch.object(research,'get',side_effect=TimeoutError()),patch.object(research.subprocess,'check_output',return_value='f'*40+'\trefs/heads/main\n'):
    assert research.revision()=='f'*40

class Archive:
    def open(self,request,timeout):
        if request.host.startswith('nsearchives.'):
            raise TimeoutError()
        return io.BytesIO(('SYMBOL,SERIES,DATE1,PREV_CLOSE,OPEN_PRICE,HIGH_PRICE,LOW_PRICE,LAST_PRICE,CLOSE_PRICE,AVG_PRICE,TTL_TRD_QNTY\n'+
            ''.join(f'SIM{i},EQ,01-Feb-2026,10,11,12,10,11,11,11,400\n' for i in range(1200))).encode())

with patch.object(nse_health.urllib.request,'build_opener',return_value=Archive()),patch.object(nse_health.time,'sleep'),patch.object(nse_health.subprocess,'check_output',return_value='["2026-02-01","2026-02-02"]'):
    checks=nse_health.archive_hashes()
    assert set(checks)=={'2026-02-01'} and len(checks['2026-02-01'])==64
print('Listing filters, alternate NSE archive, rejected wrong day and revision fallback passed.')
