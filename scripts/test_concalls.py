"""Synthetic attribution and matching checks. No live statements in test fixtures."""
import unittest
import datetime as dt
import json
import tempfile
from pathlib import Path
from call_reader import objective,interpret,period_end
from concalls import build_index,write_json_atomic,external_only_snapshot
DAY='2026-08-09'
TARGET="We expect consolidated revenue to grow 15% to 18% YoY in Q2 FY27."
class Tests(unittest.TestCase):
    def test_concall_index_is_written_atomically(self):
        with tempfile.TemporaryDirectory() as tmp:
            target=Path(tmp)/"concall-index.json"
            write_json_atomic(target,{"schema":1,"companies":{"ABC":[]}})
            self.assertEqual(json.loads(target.read_text()),{"schema":1,"companies":{"ABC":[]}})
            self.assertFalse(Path(str(target)+".tmp").exists())

    def test_published_source_pipeline_does_not_import_or_run_local_ai(self):
        source=(Path(__file__).with_name('concalls.py')).read_text(encoding='utf8')
        self.assertNotIn('from call_reader import read_pdf,interpret',source)
        self.assertNotIn('report=evidence(',source)
        self.assertIn('pre-published GitHub summaries; no local AI generation',source)
    def test_target(self):
        g=objective(TARGET,DAY)
        self.assertEqual((g['metric'],g['span'],g['end'],g['low'],g['high']),('growth','quarter','2026-09-30',15,18))
        self.assertEqual(objective("We target standalone PAT margin of 12% to 15% in FY27.",DAY)['metric'],'netMargin')
        self.assertEqual(objective("We expect consolidated revenue of ₹2,000 to 2,300 crore in FY27.",DAY)['metric'],'revenue')
        for s in [TARGET.replace('YoY',''),TARGET.replace('consolidated',''),TARGET.replace('Q2 FY27','Q1 FY27'),TARGET.replace('revenue','EBITDA margin'),TARGET.replace('15% to 18%','about 18%'),TARGET.replace('revenue','segment revenue'),TARGET.replace('Q2 FY27','Q2 FY27 or FY28'),TARGET.replace('expect','do not expect')]:
            self.assertIsNone(objective(s,DAY),s)
    def test_turn(self):
        report=interpret('MANAGEMENT: Mr. Test Executive - Chief Financial Officer\nModerator: Welcome\nSomeone Else: We target consolidated revenue of ₹500 to 600 crore in FY27.\nTest Executive: Our new facility is expected to be commissioned next year.\n\f'+TARGET+'\nTest Analyst: How confident are you of growing 22%?\nTest Executive: How confident are you about margin expansion\n',DAY)
        self.assertEqual(len(report['goals']),1)
        self.assertEqual(report['goals'][0]['page'],2)
        self.assertEqual([x['topic'] for x in report['evidence']],['capacity','revenue'])
        self.assertTrue(any('commissioned next year' in x['text'] for x in report['guidance']))
        self.assertTrue(any('grow 15%' in x['text'] for x in report['guidance']))
    def test_index(self):
        key='555555_'+'a'*36
        row={'code':'555555','id':key,'date':DAY,'quarter':'Q1 FY27','pdf':'a'*36+'.pdf',
             'summary':'summaries/Industrials/Test Ltd - Q1 FY27.md','model':'gemini-flash-lite',
             'unverified':['₹123'],'metrics_unchecked':['revenue_cr']}
        def test(**changes):
            return build_index({'555555':{'id':'TEST'}},{'calls':{key:{**row,**changes}}},dt.date(2026,9,1),'a'*40)
        indexed=test()
        self.assertIn('TEST',indexed)
        self.assertEqual(indexed['TEST'][0]['note_model'],'gemini-flash-lite')
        self.assertEqual(indexed['TEST'][0]['note_unverified'],['₹123'])
        self.assertEqual(indexed['TEST'][0]['note_metrics_unchecked'],['revenue_cr'])
        self.assertEqual(indexed['TEST'][0]['note_url'],'https://github.com/prasoonvj-del/concalls/blob/'+'a'*40+'/summaries/Industrials/Test%20Ltd%20-%20Q1%20FY27.md')
        self.assertEqual(indexed['TEST'][0]['note_raw_url'],'https://raw.githubusercontent.com/prasoonvj-del/concalls/'+'a'*40+'/summaries/Industrials/Test%20Ltd%20-%20Q1%20FY27.md')
        self.assertEqual(indexed['TEST'][0]['summary_provider'],'prasoonvj-del/concalls')
        self.assertTrue(indexed['TEST'][0]['pdf'].startswith('https://www.bseindia.com/'))
        self.assertFalse(test(date='2027-01-01'))
        self.assertFalse(test(pdf_url='https://example.invalid/not-a-filing'))
        self.assertFalse(test(quarter='Q2 FY27'))
        invalid=test(summary='summaries/../test - Q1 FY27.md')['TEST'][0]
        self.assertNotIn('note',invalid)
        self.assertNotIn('note_model',invalid)
        self.assertNotIn('note_unverified',invalid)
        many={}
        for q in range(1,5):
            for fy in range(24,27):
                quarter=f'Q{q} FY{fy}'
                end=period_end(q,2000+fy)
                date=(end+dt.timedelta(days=60)).isoformat()
                fn=f'{q}{fy:02d}'+'a'*33+'.pdf'
                k='555555_'+fn[:-4]
                many[k]={'code':'555555','id':k,'date':date,'quarter':quarter,'pdf':fn}
        history=build_index({'555555':{'id':'TEST'}},{'calls':many},dt.date(2027,4,1))
        self.assertEqual(len(history['TEST']),12)

    def test_external_only_snapshot_removes_legacy_ai_and_pins_published_notes(self):
        old={'schema':1,'rev':'a'*40,'companies':{'TEST':[{'period':'Q1 FY27','period':'Q1 FY27','note':'summaries/Industrials/Test Ltd - Q1 FY27.md',
              'report':{'ai':{'summary':'legacy generated text'}},'retry':'2026-01-01','pdf':'https://www.bseindia.com/example.pdf'}]}}
        clean=external_only_snapshot(old)
        item=clean['companies']['TEST'][0]
        self.assertEqual(clean['schema'],2)
        self.assertEqual(clean['summary_mode'],'external_published_only')
        self.assertEqual(clean['ai_status']['status'],'not_used')
        self.assertNotIn('report',item)
        self.assertNotIn('retry',item)
        self.assertEqual(item['note_url'],'https://github.com/prasoonvj-del/concalls/blob/'+'a'*40+'/summaries/Industrials/Test%20Ltd%20-%20Q1%20FY27.md')
        self.assertEqual(item['note_raw_url'],'https://raw.githubusercontent.com/prasoonvj-del/concalls/'+'a'*40+'/summaries/Industrials/Test%20Ltd%20-%20Q1%20FY27.md')
        self.assertEqual(clean['coverage']['published_summary_links'],1)
        pipeline=Path(__file__).with_name('concalls.py').read_text(encoding='utf8')
        self.assertIn("note_count=sum(bool(item.get('note'))",pipeline)
        self.assertIn("data=external_only_snapshot({'schema':2,'rev':rev,'companies':companies})",pipeline)
if __name__=='__main__':unittest.main()
