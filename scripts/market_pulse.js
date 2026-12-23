/* Pure Market Pulse adapter. Only joins validated, same-session EOD snapshots.
 * Undefined methodology stays null; this module does not invent MR20, W20 or forward odds.
 */
(function(root){
  'use strict';
  const finite = Number.isFinite;
  function build({dailyPicks=null,breadth=null,health=null}={}){
    const session = dailyPicks?.session_date || breadth?.latest || health?.latest || null;
    const validBreadth = breadth?.schema === 't1-india-breadth-v1' &&
      Array.isArray(breadth.history) && breadth.latest === session;
    const rows = validBreadth ? breadth.history : [];
    const index = rows.findIndex(x => x && x.date === session);
    const current = index >= 0 ? rows[index] : null;
    const previous = index > 0 ? rows[index - 1] : null;
    const validHealth = health?.schema === 't1-market-health-v1' && health.latest === session;
    const h = validHealth ? health : null;
    const regime = dailyPicks?.market_regime || {};
    const sources = [];
    if (dailyPicks && session) sources.push({name:'Daily Picker',provider:'NSE bhavcopy mirror (EkDost)',source:'data/daily_picks.json',asOf:session});
    if (current) sources.push({name:'T1 breadth',provider:'Derived from the same EOD universe',source:'eod/breadth.json',asOf:current.date});
    if (h) sources.push({name:'T1 Market Health',provider:'Derived from breadth and Groups snapshots',source:'eod/market-health.json',asOf:h.latest});
    return {
      sessionDate:session,
      closeTime:null,
      status:h?.exposurePosture || regime.label || null,
      statusSource:h?'Market Health':(regime.label?'Daily Picker':'Not available'),
      healthScore:finite(h?.healthScore)?h.healthScore:null,
      exposureBias:h?.exposureBias || null,
      reason:h?.confidenceReason || regime.guidance || null,
      u4:finite(current?.up4)?current.up4:null,
      u4Change:finite(current?.up4)&&finite(previous?.up4)?current.up4-previous.up4:null,
      d4:finite(current?.down4)?current.down4:null,
      d4Change:finite(current?.down4)&&finite(previous?.down4)?current.down4-previous.down4:null,
      mr20:null,
      w20:null,
      forward:{next:null,plus2:null,plus3:null,allThree:null,sampleSize:null},
      sources,
      warnings:[
        ...(!current?['Same-session breadth snapshot unavailable.']:[]),
        ...(!h?['Same-session Market Health snapshot unavailable.']:[]),
        'MR20 and W20 formulas are not defined in the current repository.',
        'No market-state-conditioned three-session forward study is available.'
      ]
    };
  }
  root.T1MarketPulse = Object.freeze({build});
})(typeof window !== 'undefined' ? window : globalThis);
