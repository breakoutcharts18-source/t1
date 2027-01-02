# T1 Telegram Live Validation Plan — Engineering V4

**Date:** 2027-01-02  
**Current Verification Status:** **ISOLATED MOCK TESTS ONLY (`liveTelegramCalls: 0`).** Live Telegram delivery has **NOT** been claimed or executed in V1–V4.

---

## 1. Evidence From Isolated Mock Validation

Verified in `scripts/test_telegram_validation.mjs` (4/4 PASS) and `evidence/v3/telegram/validation_summary.json`:

| Check | Result | Evidence |
|---|---|---|
| Confirmed `BUY` after prior `'unknown'` `TRIGGER` alert | **PASS** — NOT suppressed (`sendPhoto`, `1200×940` PNG, `59,091 B`, `sent=1, unknown=1, rejected=0`) | `evidence/v3/telegram/sample_daily_buy.png` |
| Grouped intraday screen album | **PASS** (`sendMediaGroup`, 2 photos, `1200×800` PNG, `46,857 B`) | `evidence/v3/telegram/sample_intraday_screen.png` |
| Stale signal rejection (9:40 AM stale check) | **PASS** (`staleRejectedAt940: true`) | `evidence/v3/telegram/validation_summary.json` |
| Permanent HTTP `400` handling | **PASS** — mapped to `'rejected'` (no infinite retry storm) | `channel.mjs` + `test_telegram_validation.mjs` |
| Safe logging (`deliverySummary()`) | **PASS** — strips chat secrets, private quantities, capital, account balance, and private P&L | `run.mjs` |

---

## 2. Public Channel Privacy & Content Contract

Every outbound message to the single designated public Telegram channel must satisfy:
- **Zero private portfolio fields:** No share quantities, INR capital, account balance, cash allocation, or private rupee P&L.
- **Explicit signal distinction:** Intraday `TRIGGER` alerts are labeled separately from confirmed paper `BUY` / `SELL` executions; entry and exit charts attach daily timeframe candles.
- **Honest data labeling:** Delayed quotes are marked `delayed` with exchange timestamp + session date; stale signals are dropped before send.
- **Existing channel preserved:** No changes to production channel ID, bot secret names, or `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` storage.

---

## 3. Controlled Live Validation Procedure (Requires Explicit Owner Approval)

Execute **only** after the owner explicitly authorizes sending test message(s) — preferably first to a **private staging chat ID**, then one clearly marked live smoke check to the public channel:

1. **Pre-flight check (no send):**
   - Confirm `engineering/production-reliability` Telegram fixes are merged OR run from a temporary `workflow_dispatch` on a feature test.
   - Verify `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` exist in GitHub Actions Secrets (never print or echo them).
   - Inspect whether legacy workflow `t1-telegram-check.yml` (`475513673`, last run `2026-12-31T10:29Z`) should be reused or retired.
2. **Stage 1 — Private/staging chat smoke test (recommended first):**
   - Override chat target via secret/input to owner's private DM/test group.
   - Send 1 synthetic `sendPhoto` (daily candle chart clearly watermarked `[TEST — NOT A SIGNAL]`) and 1 `sendMediaGroup` (2-chart grouped intraday sample).
   - Record Telegram `message_id`, HTTP status, and delivery receipt JSON — zero private account data.
3. **Stage 2 — Public channel single smoke message (only if explicitly approved):**
   - Post 1 brief operational notice (e.g., `[T1 Maintenance Test] Alert pipeline check — no trading signal.`) with owner consent, verify visual rendering on mobile & desktop Telegram, then optionally delete or leave pinned notice.
4. **Stage 3 — First live-market session verification (Monday `2027-01-04`, `09:30–15:30 IST`):**
   - Confirm natural `TRIGGER` and confirmed `BUY`/`SELL` alerts match `paper-data` receipts (`sent` vs `unknown` vs `rejected`).
   - Confirm duplicate suppression across consecutive 15-min runs and restart recovery after simulating a missed tick.
   - Update `ops-dashboard.html` Telegram status from `MOCK ONLY` → `LIVE VERIFIED` **only** after real `message_id` receipt is observed.

---

## 4. Rollback / Kill Switch

If malformed or duplicate alerts ever occur in production:
1. Disable `intraday.yml` / `paper.yml` Telegram step or unset the dispatch flag in Actions Variables.
2. Never commit bot tokens anywhere; if a token is ever suspected leaked, revoke it immediately via `@BotFather` and update GitHub Secrets.
