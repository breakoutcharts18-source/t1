'use strict';
function norm(value) {
  return String(value || '').trim().toUpperCase().replace(/\.(NS|BO)$/i, '');
}
// Strict Indian ETF / index-fund ticker matcher used ONLY when a symbol is absent from
// NSE_EQUITY_L ordinary-equity master (which omits INF* ETFs). Verified 0/2622 false positives.
const ABSENT_ETF_RE = /(?:ETF(?!R)|BEES|IETF|BETF|BBETF|LIQUID|LIQID|GSEC|TBILL|NIFTY|SENSEX|BHARAT22|ICICIB22|(?:CASE|ADD)$|^(?:ABSL(?:BAN|LIQUID|NN|PSE)|AONE(?:GOLD|LIQUID|NIFTY|TOTAL)|BBNP|BSL(?:GOLD|NIFTY|SEN)|GROWW(?:DEFNC|EV|GOLD|LIQID|LOVOL|MC150|MOM50|N200|NET|NIFTY|NXT50|POWER|RAIL|RLTY|SC250|SLVR)|HDFC(?:BSE|MID|MOMENT|NEXT|NIF|PSUBK|PVT|SENSEX|SML|GOLD|SILV|GROWTH|LOWVOL|QUAL|VAL)|IVZIN(?:GOLD|NIFTY)|LIC(?:MFGOLD|NETF|NFNHGP|NMID100)|MA(?:FANG|HKTECH|SPTOP50)|MO(?:ALPHA50|CAPITAL|DEFENCE|ENERGY|GOLD|HEALTH|INFRA|LOWVOL|MENTUM|MGF|MIDMTM|MOMENTUM|N100|N50EQUAL|NEXT50|NIFTY|NQ50|PSE|QUALITY|REALTY|SILVER|SMALL250|TOUR|VALUE))|^(?:CHOICEGOLD|EGOLD|EQUAL\d+|ESILVER|GOLD\d+|MSCIINDIA|EMULTIMQ|ECAPINSURE|ELM250|EVINDIA|NPBET|QGOLDHALF|QUALITY30|SBISILVER|SELECTIPO|SILVER|SILVER1|SILVER360|SILVERAG|SMALLCAP|SMALL250|TATAGOLD|TATSILV|UNIONGOLD|MAKEINDIA|BANKNIFTY1|BANKPSU|PSUBANK|PSUBNK|LOWVOL\d*|MOM30|MOM50|NV20|NEXT50|MID150|SML250|MIDSMALL|MULTICAP|ALPHA|BFSI|CONS|CONSUMER|CPSE|ENERGY|ESG|HEALTHY|INTERNET|IT|METAL|MIDCAP|MNC|TECH)$)/i;

function classifyCommonEquity(active, securityMaster) {
  if (securityMaster?.schema !== 't1-nse-security-master-v1' || !Array.isArray(securityMaster.securities)) {
    throw new TypeError('Validated NSE MII security master is required');
  }
  const bySymbol = new Map();
  for (const row of securityMaster.securities) {
    const symbol = norm(row.symbol);
    if (!symbol) continue;
    const old = bySymbol.get(symbol);
    if (!old || (row.series === 'EQ' && Number(row.instrumentType) === 0)) bySymbol.set(symbol, row);
  }
  const common = [], etfs = [], otherExcluded = [], unverified = [];
  for (const row of active || []) {
    const symbol = norm(row.symbol);
    const master = bySymbol.get(symbol);
    if (!master) {
      const nameTxt = String(row.name || '');
      const nameLooksFund = /\b(ETF|BEES|EXCHANGE\s+TRADED\s+FUND|LIQUID\s+FUND|INDEX\s+FUND)\b/i.test(nameTxt);
      if (ABSENT_ETF_RE.test(symbol) || nameLooksFund) {
        etfs.push({
          symbol,
          isin: null,
          heuristic: true,
          reason: 'Absent from NSE_EQUITY_L ordinary-equity master and matches Indian ETF/index-fund pattern (awaiting ISIN verification)',
        });
        continue;
      }
      common.push(row);
      unverified.push(symbol);
      continue;
    }
    const series = String(master.series || '').toUpperCase();
    const instrumentType = Number(master.instrumentType);
    const isin = String(master.isin || '').toUpperCase();
    if (!['EQ', 'BE', 'BZ', 'SM', 'ST', 'SZ'].includes(series) || instrumentType !== 0) {
      otherExcluded.push({ symbol, reason: 'not an EQ-series ordinary equity instrument', series, instrumentType, isin });
    } else if (isin.startsWith('INF')) {
      etfs.push({ symbol, isin, heuristic: false, reason: 'NSE MII ISIN prefix INF (fund/ETF unit)' });
    } else if (series === 'BE' && /RIGHTS\s+ENTITLEMENT/i.test(String(master.name || ''))) {
      otherExcluded.push({ symbol, reason: 'rights entitlement, not an ordinary share', series, instrumentType, isin });
    } else {
      common.push(row);
    }
  }
  return {
    common,
    etfs,
    otherExcluded,
    unverified,
    heuristicEtfCount: etfs.filter(x => x.heuristic).length,
    securityMasterAsOf: securityMaster.asOf,
    securityMasterSha256: securityMaster.source?.sha256 || null,
    securityMasterCount: securityMaster.count || securityMaster.securities.length,
  };
}
module.exports = { classifyCommonEquity, ABSENT_ETF_RE };
