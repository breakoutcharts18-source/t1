"""Publish the swing tools in the same static page. Fail the build on upstream drift."""
from pathlib import Path

def install(html):
    folder = Path(__file__).parent

    def read(name):
        return (folder / name).read_text(encoding='utf-8')

    def swap(old, replacement):
        nonlocal html
        if html.count(old) != 1:
            raise ValueError("Swing patch expected one anchor: "+old[:80])
        html=html.replace(old,replacement,1)

    remote='function remoteMetrics()' in html
    swap('</head>', '<style>'+read('swing.css')+'</style><script>'+read('swing_engine.js')+
         '\n'+read('tradebook.js')+'\n'+read('trade_lab.js')+'</script></head>')
    swap("story:'researchStory'}","story:'researchStory',plan:'researchPlan'}")
    swap('data-research="story">Business</button>', 'data-research="story">Business</button>'+
         '<button role="tab" aria-selected="false" aria-controls="researchPlan" data-research="plan" id="planTab">Trade Plan</button>')
    swap('<div id="researchBody">','<div id="researchBody"><section role="tabpanel" class="sw" id="researchPlan" hidden></section>')
    swap('<button id="sectorBtn">','<button id="journalBtn">Journal</button><button hidden id="labBtn" type="button">Edge Lab</button><button id="sectorBtn">')
    swap('>Breakout triggered</option>', '>Pivot crossed</option>')
    swap("x.triggered?'Triggered'", "x.triggered?'Pivot crossed'")
    swap('<option value="forming">','<option value="seed">Seed stage</option><option value="pull">First pullback</option><option value="three">3 weeks tight</option><option value="forming">')
    swap("const pool=metrics.filter", "Swing.attach(metrics,data,"+("remote" if remote else "false")+");const pool=metrics.filter")
    swap("else $('industryFilter').disabled=false;filter();", "else $('industryFilter').disabled=false;window.swingUI?.market();filter();")
    swap("renderEarnings();risk();draw()", "renderEarnings();risk();draw();window.swingUI?.stock()")
    swap("eodDateError(date,now)||(eodAgeDays(date,now)>4?'Source '+date+' is '+eodAgeDays(date,now)+' calendar days old':'')",
         "eodDateError(date,now)||Swing.fresh(date,now)")
    swap("for(const [date,r] of rows)m.set(date,r);","""for(const [date,r] of rows){
        const old=m.get(date);
        if(old&&old.some((v,i)=>v!==r[i]))throw Error('Conflicting candle for '+s+' on '+date+'. Review your backup before changing prices.');
        m.set(date,r);
    }""")
    swap('pending.get(s).set(r[0],r);accepted++', """const before=pending.get(s).get(r[0]);
        if(before&&before.some((v,i)=>v!==r[i]))throw Error('Conflicting candle for '+s+' on '+r[0]);
        pending.get(s).set(r[0],r);accepted++""")
    swap("if(!accepted)throw Error('No valid rows. '", "if(errors.length)throw Error('Import cancelled. '+errors.join(' · '));if(!accepted)throw Error('No valid rows. '")
    if remote:
        swap("remoteCharts[sym]=rows;if(selected===sym)draw();","remoteCharts[sym]=rows;if(selected===sym){draw();window.swingUI?.stock();}")
    swap('</body></html>', '<script id="swingDesk">'+read('swing_desk.js')+'</script><script id="edgeBt">'+read('edge_bt.js')+'</script><script id="tradeLab">'+read('trade_lab_ui.js')+'</script></body></html>')
    from apply_studio import studio
    return studio(html,remote)
