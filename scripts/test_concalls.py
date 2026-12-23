"""Synthetic attribution and matching checks. No live statements in test fixtures."""
import unittest
import datetime as dt
import json
import tempfile
from pathlib import Path
from call_reader import objective,interpret,period_end
from concalls import build_index,write_json_atomic,UPSTREAM,external_only_snapshot
DAY='2026-08-09'
TARGET="We expect consolidated revenue to grow 15% to 18% YoY in Q2 FY27."
class Tests(unittest.TestCase):
    def test_concall_index_is_written_atomically(self):
        with tempfile.TemporaryDirectory() as tmp:
            target=Path(tmp)/"concall-index.json"
            write_json_atomic(target,{"schema":1,"companies":{"ABC":[]}})
            self.assertEqual(json.loads(target.read_text()),{"schema":1,"companies":{"ABC":[]}})
            self.assertFalse(Path(str(target)+".tmp").exists())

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
        row={'code':'555555','id':key,'date':DAY,'quarter':'Q1 FY27','pdf':'a'*36+'.pdf'}
        def test(**changes):
            return build_index({'555555':{'id':'TEST'}},{'calls':{key:{**row,**changes}}},dt.date(2026,9,1),'a'*40)
        self.assertIn('TEST',test())
        valid_note=build_index({'555555':{'id':'TEST'}},{'calls':{key:{**row,'summary':'summaries/Industrials/TEST Ltd - Q1 FY27.md','model':'gemini-flash-lite','unverified':['₹123'],'metrics_unchecked':['revenue_cr']}}},dt.date(2026,9,1),'a'*40)['TEST'][0]
        self.assertEqual(valid_note['note_url'],'https://github.com/'+UPSTREAM+'/blob/'+'a'*40+'/summaries/Industrials/TEST%20Ltd%20-%20Q1%20FY27.md')
        self.assertEqual(valid_note['summary_provider'],UPSTREAM)
        self.assertEqual(valid_note['note_model'],'gemini-flash-lite')
        self.assertEqual(valid_note['note_unverified'],['₹123'])
        self.assertEqual(valid_note['note_metrics_unchecked'],['revenue_cr'])
        self.assertEqual(valid_note['pdf'],'https://www.bseindia.com/xml-data/corpfiling/AttachHis/'+'a'*36+'.pdf')
        self.assertFalse(test(date='2027-01-01'))
        self.assertFalse(test(pdf_url='https://example.invalid/not-a-filing'))
        self.assertFalse(test(quarter='Q2 FY27'))
        self.assertNotIn('note',test(summary='summaries/../test - Q1 FY27.md')['TEST'][0])
        many={}
        for q in range(1,5):
            for fy in range(24,27):
                quarter=f'Q{q} FY{fy}'
                end=period_end(q,2000+fy)
                date=(end+dt.timedelta(days=60)).isoformat()
                fn=f'{q}{fy:02d}'+'a'*33+'.pdf'
                k='555555_'+fn[:-4]
                many[k]={'code':'555555','id':k,'date':date,'quarter':quarter,'pdf':fn}
        history=build_index({'555555':{'id':'TEST'}},{'calls':many},dt.date(2027,4,1),'a'*40)
        self.assertEqual(len(history['TEST']),12)
    def test_retained_external_index_keeps_pinned_summary_links_without_ai_reports(self):
        rev='a'*40
        prior={'rev':rev,'companies':{'TEST':[{
            'period':'Q1 FY27','note':'summaries/Banks/Test Ltd - Q1 FY27.md',
            'report':{'ai':{'summary':'must be removed'}},'retry':'2026-12-25'
        }]}}
        retained=external_only_snapshot(prior)
        item=retained['companies']['TEST'][0]
        self.assertEqual(item['note_url'],'https://github.com/'+UPSTREAM+'/blob/'+rev+'/summaries/Banks/Test%20Ltd%20-%20Q1%20FY27.md')
        self.assertNotIn('report',item)
        self.assertNotIn('retry',item)
        self.assertEqual(retained['ai_status']['status'],'not_used')
        self.assertEqual(retained['coverage']['published_summary_links'],1)
    def test_workflow_never_generates_concall_ai(self):
        workflow=Path(__file__).parents[1]/".github"/"workflows"/"nse-pages.yml"
        text=workflow.read_text()
        self.assertNotIn("OPENAI_API_KEY",text)
        self.assertNotIn("python3 -u scripts/ai_research.py",text)
        self.assertIn("external_published_only",text)
    def test_external_provider_mode_is_explicit(self):
        source=Path(__file__).with_name('concalls.py').read_text()
        self.assertIn("'summary_mode':'external_published_only'",source)
        self.assertIn("'status':'not_used'",source)
        self.assertNotIn("ai_research.py",source)
        self.assertNotIn("read_pdf",source)
        self.assertNotIn("interpret(",source)
        self.assertIn("note_url",source)
if __name__=='__main__':unittest.main()
