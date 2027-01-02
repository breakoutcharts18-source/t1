"""Local fixtures only. Never depend on live archive availability in unit tests."""
import datetime as dt
from unittest.mock import patch
import nse_health
import research

date = dt.date(2026, 12, 18)
data = b'SYMBOL, SERIES, DATE OF LISTING\nTEST, EQ, 20-Aug-2026\nTEST2, BE, 20-Aug-2026\nOLD, EQ, 14-Nov-2010\n'
assert research.listings(data, date, 2) == {'TEST': '2026-08-20'}
with patch.object(research, 'get', side_effect=TimeoutError()), patch.object(
    research.subprocess, 'check_output', return_value='f' * 40 + '\trefs/heads/main\n'
):
    assert research.revision() == 'f' * 40

# nse_health.py v5.0 intentionally retired direct urllib/archive_hashes() network fetches;
# offline archive validation is thoroughly covered by scripts/test_nse_health.py (8/8).
assert not hasattr(nse_health, 'urllib'), 'nse_health v5.0 must not perform direct urllib requests'
assert not hasattr(nse_health, 'archive_hashes'), 'archive_hashes() was retired in nse_health v5.0'
assert callable(getattr(nse_health, 'build_report', None))
print('Listing filters, revision fallback, and nse_health v5.0 offline contract passed.')
