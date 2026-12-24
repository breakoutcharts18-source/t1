import csv
import unittest
from refresh_nse_security_master import parse_date, parse_security_master_text, select_security_report, build_payload, security_master_download_url, _safe_nse_response_url, _get_nse_response

def row(token, symbol, series, instrument_type, isin, name=""):
    fields = [token, symbol, series, str(instrument_type)] + ["0"] * 11 + [name, isin]
    return "|".join(fields)

class SecurityMasterTests(unittest.TestCase):
    def test_nse_response_host_allowlist(self):
        self.assertTrue(_safe_nse_response_url("https://www.nseindia.com/api/x"))
        self.assertTrue(_safe_nse_response_url("https://nsearchives.nseindia.com/content/x"))
        self.assertFalse(_safe_nse_response_url("https://evil.example/api/x"))
        self.assertFalse(_safe_nse_response_url("http://www.nseindia.com/api/x"))
        self.assertFalse(_safe_nse_response_url("https://www.nseindia.com/api/x#fragment"))

    def test_redirect_to_untrusted_host_is_blocked(self):
        class Response:
            status_code = 302
            headers = {"Location": "https://evil.example/file.csv.gz"}
            url = "https://www.nseindia.com/api/daily-reports?key=CM"
            def raise_for_status(self): pass
        class Session:
            def get(self, *args, **kwargs): return Response()
        with self.assertRaisesRegex(ValueError, "redirect target"):
            _get_nse_response(Session(), "https://www.nseindia.com/api/daily-reports?key=CM", 25)

    def test_allowlisted_redirect_is_followed_without_automatic_redirects(self):
        class Response:
            def __init__(self, status, url, headers=None):
                self.status_code=status; self.url=url; self.headers=headers or {}
            def raise_for_status(self): pass
        class Session:
            def __init__(self): self.calls=[]
            def get(self, url, **kwargs):
                self.calls.append((url,kwargs))
                if len(self.calls)==1:
                    return Response(302,url,{"Location":"https://nsearchives.nseindia.com/content/master.csv.gz"})
                return Response(200,url)
        session=Session()
        result=_get_nse_response(session,"https://www.nseindia.com/api/daily-reports?key=CM",25)
        self.assertEqual(result.status_code,200)
        self.assertEqual(len(session.calls),2)
        self.assertTrue(all(call[1]["allow_redirects"] is False for call in session.calls))
    def test_parse_mii_rows_and_final_isin(self):
        raw = "\n".join([
            "NEATCM|15.0|1482400000",
            row("1001", "SELECTIPO", "EQ", 0, "INF769K01ON4", "Nippon India ETF"),
            row("1002", "RAJMET", "EQ", 0, "INE00KV01022", "Rajnandini Metal Limited"),
            row("1003", "SBIN", "EQ", 0, "INE062A01020", "State Bank of India"),
            row("1004", "SBIN", "BE", 0, "INE062A01020", "State Bank of India"),
        ])
        out = parse_security_master_text(raw)
        by = {x["symbol"]: x for x in out}
        self.assertEqual(by["SELECTIPO"]["isin"], "INF769K01ON4")
        self.assertEqual(by["RAJMET"]["instrumentType"], 0)
        self.assertEqual(by["RAJMET"]["name"], "Rajnandini Metal Limited")
        self.assertEqual(by["SBIN"]["series"], "EQ")
        self.assertEqual(len(out), 3)

    def test_selects_expected_date_and_broader_master(self):
        reports = {
            "CurrentDay": [
                {"fileActlName":"NSE_CM_security_22122026.csv.gz","tradingDate":"22-Dec-2026",
                 "displayName":"CM - MII - Security File (NSE Listed securities)","fileSize":100},
                {"fileActlName":"NSE_CM_security_22122026.csv.gz","tradingDate":"22-Dec-2026",
                 "displayName":"CM - MII - Security File (NSE Listed and BSE Exclusive securities)","fileSize":150},
            ],
            "PreviousDay": [],
        }
        picked = select_security_report(reports, "2026-12-22")
        self.assertEqual(parse_date("2026-12-22"), "2026-12-22")
        self.assertIn("NSE Listed securities", picked["displayName"])
        reports["CurrentDay"] = [reports["CurrentDay"][1]]
        with self.assertRaisesRegex(ValueError, "not available"):
            select_security_report(reports, "2026-12-22")
        with self.assertRaisesRegex(ValueError, "not available"):
            select_security_report(reports, "2026-12-23")

    def test_official_archive_hosts_are_allowed(self):
        filename = "NSE_CM_security_22122026.csv.gz"
        self.assertEqual(
            security_master_download_url("/content/cm/" + filename, filename),
            "https://nsearchives.nseindia.com/content/cm/" + filename,
        )
        self.assertEqual(
            security_master_download_url("https://archives.nseindia.com/content/cm", filename),
            "https://archives.nseindia.com/content/cm/" + filename,
        )
        self.assertEqual(
            security_master_download_url("https://nsearchives.nseindia.com/content/cm", filename),
            "https://nsearchives.nseindia.com/content/cm/" + filename,
        )
        self.assertEqual(
            security_master_download_url("https://www.nseindia.com/content/cm", filename),
            "https://www.nseindia.com/content/cm/" + filename,
        )
        self.assertEqual(
            security_master_download_url("https://nsearchives.nseindia.in/content/cm", filename),
            "https://nsearchives.nseindia.in/content/cm/" + filename,
        )
        self.assertEqual(
            security_master_download_url("https://archives.nseindia.in/content/cm", filename),
            "https://archives.nseindia.in/content/cm/" + filename,
        )
        self.assertEqual(
            security_master_download_url("//archives.nseindia.com/content/cm", filename),
            "https://archives.nseindia.com/content/cm/" + filename,
        )

    def test_untrusted_hosts_and_schemes_are_rejected(self):
        filename = "NSE_CM_security_22122026.csv.gz"
        for url in (
            "https://nsearchives.nseindia.com.attacker.example/content",
            "https://nsearchives.nseindia.in.attacker.example/content",
            "https://attacker.example/nsearchives.nseindia.com",
            "http://nsearchives.nseindia.com/content",
            "https://user@nsearchives.nseindia.com/content",
        ):
            with self.subTest(url=url), self.assertRaises(ValueError):
                security_master_download_url(url, filename)

    def test_payload_requires_matching_date_and_nonempty_rows(self):
        securities = [{"symbol":"RAJMET","series":"EQ","instrumentType":0,"isin":"INE00KV01022"}]
        source = {"tradingDate":"2026-12-22","sha256":"abc"}
        payload = build_payload("2026-12-22", securities, source)
        self.assertEqual(payload["schema"], "t1-nse-security-master-v1")
        self.assertEqual(payload["count"], 1)
        with self.assertRaises(ValueError):
            build_payload("2026-12-23", securities, source)
        with self.assertRaises(ValueError):
            build_payload("2026-12-22", [], source)

    def test_parse_iso_tagged_mii_csv_header(self):
        header = ["FinInstrmId", "TckrSymb", "SctySrs", "FinInstrmNm", "ISIN",
                  "NewBrdLotQty", "ParVal", "SctyTpFlg", "BidIntrvl"]
        rows = [
            ["1001", "RELIANCE", "EQ", "Reliance Industries Limited", "INE002A01018", "1", "10", "0", "0.05"],
            ["1002", "SBIN", "BE", "State Bank of India", "INE062A01020", "1", "1", "0", "0.05"],
            ["1003", "SBIN", "EQ", "State Bank of India", "INE062A01020", "1", "1", "0", "0.05"],
        ]
        import io
        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow(header)
        writer.writerows(rows)
        parsed = parse_security_master_text(output.getvalue())
        by = {item["symbol"]: item for item in parsed}
        self.assertEqual(set(by), {"RELIANCE", "SBIN"})
        self.assertEqual(by["RELIANCE"]["isin"], "INE002A01018")
        self.assertEqual(by["RELIANCE"]["name"], "Reliance Industries Limited")
        self.assertEqual(by["SBIN"]["series"], "EQ")
        self.assertEqual(by["SBIN"]["instrumentType"], 0)

    def test_iso_tagged_parser_is_column_order_independent(self):
        raw = """ISIN,FinInstrmNm,SctyTpFlg,SctySrs,TckrSymb,FinInstrmId
INE002A01018,"Reliance Industries, Limited",0,EQ,RELIANCE,1001
"""
        parsed = parse_security_master_text(raw)
        self.assertEqual(parsed[0]["symbol"], "RELIANCE")
        self.assertEqual(parsed[0]["name"], "Reliance Industries, Limited")

if __name__ == "__main__":
    unittest.main()
