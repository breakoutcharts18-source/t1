"""Optional, source-grounded AI synthesis for indexed earnings-call PDFs.

Requires OPENAI_API_KEY in the CI environment. The published JSON contains
short cited findings only; source PDFs and credentials are never published.
"""
import datetime as dt
import hashlib
import json
import math
import os
from pathlib import Path
import re
import urllib.request
import urllib.parse

from call_reader import read_pdf

ALLOWED_HOSTS = {"www.bseindia.com", "www.divislabs.com", "www.rossari.com"}
FIELDS = ("positives", "risks", "execution", "guidance", "qa", "watchlist", "margins", "capex", "tone", "quarter_changes")


def valid_item(x, allowed_pages=None):
    return (isinstance(x, dict) and isinstance(x.get("text"), str)
            and 18 <= len(x["text"]) <= 420
            and isinstance(x.get("page"), int) and 1 <= x["page"] <= 90
            and isinstance(x.get("speaker", ""), str)
            and len(x.get("speaker", "")) <= 60
            and (allowed_pages is None or x["page"] in allowed_pages))


def validate_ai(obj, model, digest, generated_at=None, allowed_pages=None):
    if not isinstance(obj, dict):
        raise ValueError("AI response is not an object")
    summary = obj.get("summary")
    if not isinstance(summary, str) or not 80 <= len(summary.strip()) <= 1200:
        raise ValueError("AI summary missing or out of bounds")
    clean = {"version": 1, "provider": "OpenAI", "model": model,
             "generated_at": generated_at or dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
             "source_sha256": digest, "summary": summary.strip()}
    for field in FIELDS:
        rows = obj.get(field, [])
        if not isinstance(rows, list) or len(rows) > 8 or not all(valid_item(x, allowed_pages) for x in rows):
            raise ValueError("Invalid cited AI field: " + field)
        clean[field] = [{"text": x["text"].strip(), "page": x["page"],
                         "speaker": x.get("speaker", "").strip()} for x in rows]
    return clean


def fetch_pdf(url):
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme != "https" or parsed.hostname not in ALLOWED_HOSTS or parsed.username or parsed.password:
        raise ValueError("Transcript host is not allow-listed")
    req = urllib.request.Request(url, headers={"User-Agent": "T1-Research/1.0"})
    with urllib.request.urlopen(req, timeout=22) as response:
        raw = response.read(9_000_001)
    if len(raw) > 9_000_000 or not raw.startswith(b"%PDF-"):
        raise ValueError("Invalid or oversized transcript PDF")
    return raw


def transcript_excerpt(text, limit=78000):
    pages = text.split("\f")
    numbered = [f"[PDF PAGE {i}]\n{p.strip()}" for i, p in enumerate(pages, 1) if p.strip()]
    joined = "\n\n".join(numbered)
    if len(joined) <= limit:
        return joined
    # Keep the opening context and the later management Q&A, with page labels.
    head, tail = [], []
    used = 0
    for page in numbered:
        if used + len(page) + 2 > limit // 2:
            break
        head.append(page)
        used += len(page) + 2
    used = 0
    for page in reversed(numbered):
        if used + len(page) + 2 > limit // 2:
            break
        tail.append(page)
        used += len(page) + 2
    return "\n\n".join(head) + "\n\n[INTERMEDIATE PAGES OMITTED FOR CONTEXT LIMIT]\n\n" + "\n\n".join(reversed(tail))


def ask_openai(text, sym, period, date, model, key):
    system = (
        "You are a forensic equity research analyst. Analyse only the supplied earnings-call transcript. "
        "Do not invent facts, numbers, speakers, page references, promises or causal explanations. "
        "Separate management statements from analyst questions. Cite the physical PDF page for every "
        "bullet. If a topic is absent, return an empty array. Distinguish completed facts, current "
        "execution, future guidance and risks. Never turn vague optimism into numeric guidance. "
        "Do not make a buy/sell recommendation or predict share returns. Return valid JSON only."
    )
    user = f"""Company: {sym}
Call period: {period}
Filing date: {date}

Produce a JSON object with:
- summary: 2-4 sentence factual overview.
- positives: up to 5 management-supported positives.
- risks: up to 5 explicit risks or constraints.
- execution: up to 5 capex, capacity, commissioning, order-book or operating execution updates.
- guidance: up to 5 explicit future targets/outlook statements; do not invent numeric targets.
- qa: up to 5 material analyst questions AND management answers. The text must make clear which is which.
- watchlist: up to 5 measurable milestones or unresolved items investors should monitor.\n- margins: up to 5 explicit margin, pricing, product-mix, cost, or profitability statements.\n- capex: up to 5 explicit capital-expenditure amounts, timing, funding, commissioning or utilisation updates. Do not duplicate generic execution points.\n- tone: up to 3 short evidence-backed observations about management confidence, caution or uncertainty; cite each page. Do not assign a numeric sentiment score.\n- quarter_changes: up to 5 explicit statements comparing current-quarter performance, outlook or execution with the previous quarter or prior call. If the transcript does not make a comparison, return an empty array.

Each array item must be {{ "text": "...", "page": 1, "speaker": "..." }}. Use an integer page from the transcript labels. For analyst questions use speaker "Analyst question"; for management answers use the actual printed speaker only if identifiable. Use empty arrays where unsupported. Keep each bullet under 420 characters.

Transcript:
{text}"""
    payload = {"model": model, "reasoning_effort": "none", "max_completion_tokens": 2200,
               "response_format": {"type": "json_object"},
               "messages": [{"role": "system", "content": system},
                            {"role": "user", "content": user}]}
    req = urllib.request.Request(
        "https://api.openai.com/v1/chat/completions",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Authorization": "Bearer " + key,
                 "Content-Type": "application/json",
                 "User-Agent": "T1-Research/1.0"},
        method="POST")
    with urllib.request.urlopen(req, timeout=55) as response:
        result = json.loads(response.read(1_500_000))
    content = result["choices"][0]["message"]["content"]
    parsed = json.loads(content)
    return parsed


def estimate_cost(excerpts, model, input_rate=None, output_rate=None, output_cap=2200):
    """Conservative standard-API estimate; output is budgeted at max_tokens."""
    defaults = {"gpt-5.4-mini": (0.75, 4.50)}
    rates = defaults.get(model)
    try:
        input_rate = float(input_rate) if input_rate is not None else (rates[0] if rates else None)
        output_rate = float(output_rate) if output_rate is not None else (rates[1] if rates else None)
    except (TypeError, ValueError):
        return None
    if (input_rate is None or output_rate is None or
            not math.isfinite(input_rate) or not math.isfinite(output_rate) or
            input_rate < 0 or output_rate < 0 or output_cap < 0):
        return None
    # Approximate 4 characters/token and include a fixed allowance for the
    # system/user instructions and JSON framing. Output uses the full cap.
    input_tokens = sum(math.ceil((len(x) + 1800) / 4) for x in excerpts)
    output_tokens = len(excerpts) * int(output_cap)
    usd = input_tokens * input_rate / 1_000_000 + output_tokens * output_rate / 1_000_000
    return {"calls": len(excerpts), "estimated_input_tokens": input_tokens,
            "output_token_budget": output_tokens, "estimated_max_usd": round(usd, 6),
            "input_usd_per_million": input_rate, "output_usd_per_million": output_rate}


def run(path):
    path = Path(path)
    data = json.loads(path.read_text(encoding="utf-8"))
    if data.get("schema") != 1 or not isinstance(data.get("companies"), dict):
        raise ValueError("Unexpected concall index schema")
    key = os.environ.get("OPENAI_API_KEY", "").strip()
    model = os.environ.get("T1_AI_MODEL", "gpt-5.4-mini").strip() or "gpt-5.4-mini"
    max_calls = max(0, min(20, int(os.environ.get("T1_AI_MAX_CALLS", "8"))))
    if not key:
        data["ai_status"] = {"status": "not_configured",
                             "message": "Add OPENAI_API_KEY to GitHub Actions secrets to enable transcript AI synthesis.",
                             "updated": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")}
        path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print("AI synthesis skipped: OPENAI_API_KEY is not configured; existing transcript evidence retained.")
        return
    pending = []
    for sym, calls in data["companies"].items():
        if not isinstance(calls, list):
            continue
        for item in calls:
            report = item.get("report") if isinstance(item, dict) else None
            if not isinstance(report, dict) or not report.get("pdf") or not report.get("sha"):
                continue
            ai = report.get("ai")
            if isinstance(ai, dict) and ai.get("version") == 1 and ai.get("source_sha256") == report.get("sha"):
                continue
            if report.get("ai_retry_after", "") > dt.datetime.now(dt.timezone.utc).date().isoformat():
                continue
            pending.append((item.get("date", ""), sym, item))
    pending.sort(key=lambda x: (x[0], x[1]), reverse=True)
    updated = failed = 0
    prepared = []
    for date, sym, item in pending[:max_calls]:
        report = item["report"]
        try:
            raw = fetch_pdf(report["pdf"])
            digest = hashlib.sha256(raw).hexdigest()
            if digest != report["sha"]:
                raise ValueError("Transcript PDF hash differs from indexed evidence")
            excerpt = transcript_excerpt(read_pdf(raw))
            prepared.append((date, sym, item, digest, excerpt))
        except Exception as exc:
            report["ai_error"] = type(exc).__name__ + ": " + str(exc)[:160]
            report["ai_retry_after"] = (dt.datetime.now(dt.timezone.utc).date() + dt.timedelta(days=2)).isoformat()
            failed += 1
            print("AI transcript preflight:", sym, item.get("period"), "failed:", type(exc).__name__)

    pricing = estimate_cost(
        [x[4] for x in prepared], model,
        os.environ.get("T1_AI_INPUT_USD_PER_MILLION"),
        os.environ.get("T1_AI_OUTPUT_USD_PER_MILLION"))
    if pricing is None and prepared:
        data["ai_status"] = {
            "status": "pricing_required", "model": model, "updated": 0,
            "failed": failed, "pending": len(pending),
            "message": "No AI calls made: configure T1_AI_INPUT_USD_PER_MILLION and T1_AI_OUTPUT_USD_PER_MILLION for this model."
        }
        path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print("AI synthesis halted: pricing unknown for model", model)
        return
    if pricing:
        print("AI cost preflight (upper estimate):", json.dumps(pricing, sort_keys=True))

    for date, sym, item, digest, excerpt in prepared:
        report = item["report"]
        try:
            result = ask_openai(excerpt, sym, item.get("period", ""), date, model, key)
            allowed_pages = {int(n) for n in re.findall(r"\[PDF PAGE (\d+)\]", excerpt)}
            report["ai"] = validate_ai(result, model, digest, allowed_pages=allowed_pages)
            report.pop("ai_error", None)
            report.pop("ai_retry_after", None)
            updated += 1
            print("AI transcript synthesis:", sym, item.get("period"), "completed")
        except Exception as exc:
            report["ai_error"] = type(exc).__name__ + ": " + str(exc)[:160]
            report["ai_retry_after"] = (dt.datetime.now(dt.timezone.utc).date() + dt.timedelta(days=2)).isoformat()
            failed += 1
            print("AI transcript synthesis:", sym, item.get("period"), "failed:", type(exc).__name__)
    remaining = max(0, len(pending) - min(max_calls, len(pending)))
    data["ai_status"] = {
        "status": "complete" if remaining == 0 and failed == 0 else "partial",
        "model": model, "updated": updated, "failed": failed,
        "pending": remaining, "cost_estimate": pricing,
        "updated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    }
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print("AI synthesis status:", data["ai_status"])


if __name__ == "__main__":
    import sys
    if len(sys.argv) != 2:
        raise SystemExit("usage: ai_research.py CONCALL_INDEX.json")
    run(sys.argv[1])
