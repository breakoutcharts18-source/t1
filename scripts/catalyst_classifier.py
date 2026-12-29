"""Full Indian equity event classifier for the Events & Catalysts timeline.

Promotes the finer-grained distinctions originally in scripts/feeds.js (audio,
transcript, presentation, call notice, ratings, M&A, governance) and expands
them across all 7 checklist groups: Results, Investor communication, Business,
Capital, Ownership, Risk, and External.
"""
from __future__ import annotations

import re
import urllib.parse

GROUP_LABELS = {
    "results": "Results",
    "investor_comm": "Investor communication",
    "business": "Business",
    "capital": "Capital",
    "ownership": "Ownership",
    "risk": "Risk",
    "external": "External",
    "other": "Other",
}

EVENT_TYPE_LABELS = {
    # Results
    "board_meeting_notice": "Board meeting notice",
    "board_outcome": "Board meeting outcome",
    "results": "Financial results",
    # Investor communication
    "concall_schedule": "Concall schedule",
    "presentation": "Investor presentation",
    "concall_audio": "Concall audio",
    "transcript": "Concall transcript",
    # Business
    "order_win": "Order win",
    "capex": "Capex / expansion",
    "commissioning": "Commissioning",
    "acquisition": "Acquisition / merger",
    "demerger": "Demerger / spin-off",
    "approval": "Regulatory / business approval",
    # Capital
    "dividend": "Dividend",
    "bonus": "Bonus issue",
    "split": "Stock split",
    "buyback": "Buyback",
    "qip": "QIP",
    "preferential_issue": "Preferential issue",
    "rights": "Rights issue",
    # Ownership
    "insider_trade": "Insider trade (PIT)",
    "pledge": "Pledge disclosure",
    "takeover_disclosure": "Takeover (SAST)",
    "shareholding": "Shareholding pattern",
    "bulk_block_deal": "Bulk / block deal",
    # Risk
    "auditor_exit": "Auditor exit",
    "kmp_exit": "Key management exit",
    "rating_change": "Credit rating change",
    "litigation": "Litigation",
    "penalty": "Penalty / fine",
    "fraud": "Fraud / forensic",
    "default": "Default / insolvency",
    "regulator_action": "Regulator action",
    "surveillance": "ASM / GSM surveillance",
    # External & fallback
    "trading_window": "Trading window notice",
    "external_shock": "External / macro shock",
    "announcement": "Corporate announcement",
}

CATALYST_WORTHY_TYPES = frozenset(
    {
        "results",
        "board_outcome",
        "order_win",
        "capex",
        "commissioning",
        "acquisition",
        "demerger",
        "approval",
        "dividend",
        "bonus",
        "split",
        "buyback",
        "qip",
        "preferential_issue",
        "rights",
        "pledge",
        "takeover_disclosure",
        "auditor_exit",
        "kmp_exit",
        "rating_change",
        "litigation",
        "penalty",
        "fraud",
        "default",
        "regulator_action",
        "surveillance",
        "external_shock",
    }
)

_CANCEL_RE = re.compile(r"\b(?:cancell?ed|cancellation|called off|not held)\b|\b(?:meeting|offer|issue|order|deal|tender|bid)\s+(?:has\s+been\s+)?withdrawn\b", re.I)
_RESCHED_RE = re.compile(
    r"\b(?:reschedul(?:ed|ing)|postpon(?:ed|ement)|adjourn(?:ed|ment)|prepon(?:ed|ement)|change in date)\b"
    r"|\b(?:meeting|call|agm|egm|results?|hearing)\s+(?:is\s+|has\s+been\s+)?deferred\b",
    re.I,
)
_REVISED_RE = re.compile(
    r"\b(?:corrigendum|addendum|rectification|superseding|re-submitted|updated filing)\b"
    r"|\brevised\s+(?:financial\s+|quarterly\s+|annual\s+|unaudited\s+|audited\s+)?(?:results?|statement|filing|intimation|presentation|outcome|schedule|notice|disclosure|shareholding|press\s+release|transcript)\b"
    r"|\bamended\s+(?:financial\s+)?(?:results?|statement|filing|intimation|presentation|outcome|schedule|notice|disclosure)\b",
    re.I,
)
_PLANNED_RE = re.compile(
    r"will (?:also )?(?:be (?:made |uploaded|published|provided|available|shared)|upload|publish|provide|share)"
    r"|shall be (?:uploaded|provided|shared|available)|will follow",
    re.I,
)


def _filename_hint(url: str) -> str:
    if not url:
        return ""
    try:
        return urllib.parse.unquote(urllib.parse.urlparse(url).path.rsplit("/", 1)[-1])
    except ValueError:
        return ""


def detect_status_hint(subject: str, text: str, kind: str = "") -> str:
    """Return 'cancelled' | 'rescheduled' | 'revised' | 'confirmed'."""
    blob = f"{subject} {text}"
    if kind == "ex":
        return "confirmed"
    # Credit rating withdrawn is a rating action, not a cancelled corporate event
    is_rating_withdrawn = bool(re.search(r"\brating\w*\s+withdrawn\b|\bwithdrawn\b.{0,24}\brating\b", blob, re.I))
    if not is_rating_withdrawn and _CANCEL_RE.search(blob):
        return "cancelled"
    if _RESCHED_RE.search(blob) and not re.search(r"\bdeferred\s+(?:tax|revenue|consideration|payment|liability|asset|compensation)\b", blob, re.I):
        return "rescheduled"
    if _REVISED_RE.search(blob):
        return "revised"
    return "confirmed"


def classify_event(subject: str, text: str, url: str = "", kind: str = "") -> tuple[str, str]:
    """Return (event_type, event_group) with high precision for Indian exchange filings."""
    file_hint = _filename_hint(url)
    subj_clean = re.sub(r"[_.-]+", " ", str(subject or "")).lower()
    blob = re.sub(r"[_.-]+", " ", f"{subject} {text} {file_hint}").lower()
    subj_text = f"{subject} {text}".lower()

    # 0. Routine trading-window closures must NEVER be misclassified as results or risk filings
    if re.search(r"\b(?:closure\s+of\s+)?trading\s+window\b", subj_clean) or (
        re.search(r"\btrading\s+window\s+(?:shall\s+remain\s+)?closed\b|\bclosure\s+of\s+trading\s+window\b", blob)
        and not re.search(r"\b(?:outcome\s+of\s+(?:the\s+)?board\s+meeting|board\s+meeting\s+(?:intimation|outcome)|intimation\s+of\s+board\s+meeting|financial\s+results?|order\s+win)\b", subj_clean)
    ):
        return "trading_window", "other"

    # 1. Explicit Risk & Governance signals (prioritized so negative catalysts aren't buried)
    if re.search(r"\b(?:auditor\s+resign\w*|resignation\s+of\s+(?:the\s+)?(?:statutory\s+)?auditor|change\s+in\s+auditor|cessation\s+of\s+(?:statutory\s+)?auditor)\b", blob):
        return "auditor_exit", "risk"
    if re.search(r"\b(?:fraud|forensic\s+audit|misappropriation|embezzlement|whistle\s*blower)\b", blob):
        return "fraud", "risk"
    if re.search(r"\b(?:default(?:ed)?\s+on|nclt\b|cirp\b|insolvenc\w*|bankrupt\w*|one[\s-]time\s+settlement|\bnpa\b)\b", blob):
        return "default", "risk"
    if re.search(r"\b(?:additional\s+surveillance|graded\s+surveillance|trading\s+suspens\w*|suspen\w*\s+from\s+trading|(?:asm|gsm)\s+(?:stage|list|framework|surveillance|measure))\b", blob):
        return "surveillance", "risk"
    if re.search(r"\b(?:sebi\s+(?:order|debar\w*|show\s+cause|direction|action)|show\s+cause\s+notice|regulator(?:y)?\s+action|enforcement\s+directorate|income\s+tax\s+(?:search|raid))\b", blob):
        return "regulator_action", "risk"
    if re.search(r"\b(?:penalt(?:y|ies)|fine\s+(?:imposed|levied)|compounding\s+fee|adjudication\s+order|gst\s+demand|tax\s+demand)\b", blob):
        return "penalty", "risk"
    if (
        re.search(r"\b(?:litigation|lawsuit|arbitration|court\s+order|tribunal|writ\s+petition|legal\s+notice|dispute)\b", subj_clean)
        or (
            re.search(r"\b(?:litigation|lawsuit|arbitration|court\s+order|writ\s+petition|legal\s+notice)\b", blob)
            and not re.search(r"\bno\s+(?:pending|material)\s+litigation\b|\bresults?\s+note\b", blob)
            and not re.search(r"\b(?:order\s+win|financial\s+results?|investor\s+presentation)\b", subj_clean)
        )
    ):
        return "litigation", "risk"
    if re.search(r"\b(?:credit\s+rating|rating\s+(?:revision|action|downgrad\w*|upgrad\w*|reaffirm\w*|assigned|withdrawn)|crisil|icra|care\s+ratings?|india\s+ratings?|acuite|brickwork)\b", blob):
        return "rating_change", "risk"
    kmp_role = re.search(
        r"\b(?:cfo|ceo|managing\s+director|chief\s+financial|chief\s+executive|company\s+secretary|kmp|key\s+managerial|whole[\s-]time\s+director|coo|cto)\b|\bmd\b(?!\s*&)",
        blob,
    )
    if kmp_role and re.search(
        r"\b(?:resignation|cessation|stepping\s+down|relieved|termination)\b|\bexit\s+of\b",
        blob,
    ):
        return "kmp_exit", "risk"

    # 2. Investor Communication (distinguish transcript vs audio vs presentation vs schedule)
    is_call = bool(re.search(r"earnings?\s*(?:conference\s*)?call|results?\s*call|conference\s*call|\bcon\s*call\b|analyst.{0,18}meet|investor.{0,18}meet|institutional\s+meet|road\s*show", blob))
    planned = bool(_PLANNED_RE.search(subj_text))
    if re.search(r"transcri(?:pt|bt)", blob) and (not planned or re.search(r"transcript", file_hint, re.I)) and not (
        re.search(r"\b(?:agm|egm)\b|general\s+meeting", blob) and not is_call
    ):
        return "transcript", "investor_comm"
    if re.search(r"\b(?:audio|video|recording|webcast\s+replay)\b", blob) and (is_call or re.search(r"earnings|financial\s+results?", blob)) and (
        not planned or re.search(r"audio|recording|video", file_hint, re.I)
    ):
        return "concall_audio", "investor_comm"
    if re.search(r"investor.{0,20}present(?:ation|ed)|corporate\s+presentation|analyst\s+presentation|earnings?\s+deck|investor\s+deck", blob):
        return "presentation", "investor_comm"
    if is_call:
        return "concall_schedule", "investor_comm"

    # 3. Board meetings & Results
    is_bm_outcome = bool(re.search(r"\b(?:outcome\s+of\s+(?:the\s+)?board\s+meeting|board\s+meeting\s+outcome)\b", blob))
    if kind == "board" or (re.search(r"\bboard\s+meeting\b", blob) and not is_bm_outcome):
        if re.search(r"\boutcome\s+of\b", blob):
            return "board_outcome", "results"
        return "board_meeting_notice", "results"
    if is_bm_outcome:
        if re.search(r"financial\s+results?|quarterly\s+results?|audited\s+results?|unaudited\s+results?", blob):
            return "results", "results"
        return "board_outcome", "results"
    if re.search(r"financial\s+results?|quarterly\s+results?|annual\s+results?|earnings?\s+release|results?\s+press\s+release|audited\s+results?|unaudited\s+results?", blob):
        return "results", "results"

    # 4. Capital actions
    if re.search(r"\bdividend\b", blob):
        return "dividend", "capital"
    if re.search(r"\bbonus\b", blob) and not re.search(r"bonus\s+(?:paid|scheme|shares?\s+allotted\s+under\s+esop)", blob):
        return "bonus", "capital"
    if re.search(r"\bstock\s+split\b|\bsub[\s-]division\b|split\s+of\s+(?:equity\s+)?shares?", blob):
        return "split", "capital"
    if re.search(r"\bbuy[\s-]?back\b", blob):
        return "buyback", "capital"
    if re.search(r"\bqip\b|qualified\s+institutional\s+placement", blob):
        return "qip", "capital"
    if re.search(r"preferential\s+(?:issue|allotment)", blob):
        return "preferential_issue", "capital"
    if re.search(r"\brights?\s+issue\b|\brights?\s+entitlement\b", blob):
        return "rights", "capital"

    # 5. Business catalysts
    if re.search(r"order\s+win|orders?\s+received|receipt\s+of\s+order|award\s+of\s+(?:order|contract)|work\s+order|letter\s+of\s+(?:award|intent)|\bloa\b|\bloi\b|contract\s+awarded|bagged\s+(?:an\s+)?order", blob):
        return "order_win", "business"
    if re.search(r"demerg\w*|spin[\s-]?off", blob):
        return "demerger", "business"
    if re.search(r"acquisit\w*|acquired|merger|amalgamation|scheme\s+of\s+arrangement|divestment|slump\s+sale|joint\s+venture", blob):
        return "acquisition", "business"
    if re.search(r"commission(?:ed|ing)|commercial\s+production|commencement\s+of\s+production|went\s+live|cod\s+achieved", blob):
        return "commissioning", "business"
    if re.search(r"capacity\s+(?:addition|expansion)|capex|capital\s+expenditure|greenfield|brownfield|new\s+(?:plant|facility|unit)|expansion\s+plan", blob):
        return "capex", "business"
    if re.search(r"\b(?:usfda|fda|anda|eip|eia|environmental\s+clearance|dcgi|rbi|irdai|sebi)\s+approv\w*|\bapprov(?:al|ed)\s+(?:from|by|received)\b|\beir\b|\bno\s+observation\b", blob):
        return "approval", "business"

    # 6. Ownership disclosures
    if re.search(r"insider\s+trad\w*|prohibition\s+of\s+insider|\bpit\b.{0,12}reg|\bpit\b.{0,16}form\s+[cd]\b", blob):
        return "insider_trade", "ownership"
    if re.search(r"\bpledge\b|encumbrance|invocation\s+of\s+pledge|release\s+of\s+pledge", blob):
        return "pledge", "ownership"
    if re.search(r"\bsast\b|substantial\s+acquisition|takeover\s+reg|open\s+offer|reg(?:ulation)?\s*29\([12]\)", blob):
        return "takeover_disclosure", "ownership"
    if re.search(r"shareholding\s+pattern|\bshp\b|reg(?:ulation)?\s*31\b", blob):
        return "shareholding", "ownership"
    if re.search(r"bulk\s+deal|block\s+deal", blob):
        return "bulk_block_deal", "ownership"

    return "announcement", "other"
