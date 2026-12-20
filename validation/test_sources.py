import datetime as dt
import json
from sources import parse_index,calendar
header=b'Index Name,Index Date,Open Index Value,Closing Index Value\n'
line=b'Nifty 500,17-12-2026,101,102\n'
assert parse_index(header+line,dt.date(2026,12,17))==[101,102]
for body in (line*2,line.replace(b'17-',b'18-'),line.replace(b'102',b'NaN'),line.replace(b'500',b'50')):
    try:
        parse_index(header+body,dt.date(2026,12,17))
        raise AssertionError('Invalid Nifty data accepted')
    except ValueError:
        pass
doc={'CM':[{'tradingDate':f'{n:02}-Jan-2027'} for n in range(1,16)]}
assert '2027-01-04' in calendar(json.dumps(doc).encode())['2027']
assert '2027-01-03' not in calendar(json.dumps(doc).encode())['2027']
assert calendar(b'{"CM":[]}')=={}
print('Calendar and benchmark validation passed.')
