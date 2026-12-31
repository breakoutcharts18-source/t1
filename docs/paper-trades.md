# T1 private paper trades

Open [Private paper trades](https://breakoutcharts18-source.github.io/t1/paper/) from either lab or All Tools. The owner sets this up once. This tracker has no broker connection, wallet, order endpoint or access to browser portfolios.

## Start

1. Generate a history key on that page and store a copy in a password manager. Keep the page open. It locks after ten idle minutes.
2. Create a dedicated Telegram bot with [BotFather](https://t.me/BotFather) using `/newbot`. Do not use a bot connected to another webhook or polling service.
3. In [Actions secrets](https://github.com/breakoutcharts18-source/t1/settings/secrets/actions) add two repository secrets. Put the 43-character key in `T1_PAPER_KEY` and the token in `T1_PAPER_BOT_TOKEN`. Never paste them into a GitHub issue, workflow input or Telegram message.
4. Send the page’s pairing command privately to your own bot. Keep that command private. The bot accepts only a matching private message from the sender's own chat, sent within 24 hours. Use the command as your last message before the first check.
5. Run [T1 private paper trades](https://github.com/breakoutcharts18-source/t1/actions/workflows/paper.yml) on main. Wait for the pairing confirmation, then unlock the journal with the original key. If setup times out, run the workflow with the key configured, unlock the new journal and send the command shown there. Run once more.

## Connect one Telegram group

1. Add the same bot to the intended group and let it post messages. Keep bot privacy mode on.
2. Use **Copy group command** in the unlocked journal, or type `/t1link@YourBotUsername` with your bot’s actual username. Send the command in the group or desired forum topic as the same person who paired in private. Anonymous administrators, forwarded messages, channels and other members cannot subscribe. Never share your private pairing command, key or token in a group.
3. Wait for the next T1 check or run **T1 private paper trades** on main. The bot posts one confirmation in the chosen group. A new group starts with future confirmed events only. Its messages include lab, date, stock, simulated price, initial stop when available and a standard exit reason. Position sizes, realised P&L and detailed history stay private. See delivery status per destination in the journal.
4. To stop, send `/t1unlink` in the private bot chat or `/t1unlink@YourBotUsername` in the linked group. T1 processes commands during workflow runs. For immediate removal, remove the bot from the group. To switch groups or topics, disconnect first and then link the new one.

One group can be linked at a time. T1 ignores commands more than 24 hours old. If a check is missed or permissions change, check the journal and send the command again. T1 stores the group destination, topic, title, update cursor and delivery state in encrypted history. Only the current paired account can enable delivery. No chat transcript is saved.

## Intraday screen alerts

The paired private chat and the group already connected when this feature was enabled receive [intraday charts](INTRADAY.md#telegram-charts). Newly linked groups start with only paper alerts. To enable charts in a new group or topic, the paired owner sends `/t1screenson@YourBotUsername` there. Use `/t1screensoff@YourBotUsername` there to pause group charts. Use `/t1screensoff` or `/t1screenson` in the private chat to change private charts only. Replace the username with the bot's actual username. T1 checks commands on paper runs and before sending fresh screen alerts. Confirm the status in the unlocked journal.

Each destination has separate receipts in encrypted history. An interrupted send with an uncertain outcome stays marked unknown to avoid duplicates. A definite rejection can be retried only on a fresh scan of the same first match. A screen alert never changes either portfolio. No local installation is required.

## What the history means

- A separate forward journal starts on the first configured check. Earlier browser history stays on its original device. No retroactive notifications are sent for old trades. Events before pairing remain history only.
- Swing follows the published, market-filtered simulation. Existing holdings are marked carried. A later exit requires its explicit matching fill, which the simulation can publish in a subsequent session. Revisions, missing positions and strategy changes can leave a holding unverified. Inspect the lab before relying on it.
- ALPHA uses the paper monitor, allocation and delivery costs from this repository. New orders need a confirmed signal observed before the next open. A later completed OHLCV bar verifies that open. A missing session, unusable candle, gap beyond the chase limit, stop breach at the open or failed risk check can prevent entry. The close, invalidation, trailing stop, trend and time rules govern exits. Unavailable optional research inputs and the independent start date can produce differences from an existing browser simulation.
- Results group closed forward positions by strategy and entry context. Swing uses the prior market trend filter. ALPHA uses the signal-day regime. Compare sample counts before interpreting returns. Small or missing samples do not establish an edge.
- Successful T1 data refreshes trigger checks. Weekday catch-ups and manual runs also check the same feeds. Delayed quotes can mark existing holdings while fresh. No delayed quote, screener match or watchlist item generates a fill. Alerts can arrive well after the simulated trade. A missed publication can mean a missed trade.

## Privacy and recovery

The public paper-data branch contains only an encrypted ledger. Commit times and file sizes are visible. The key unlocks all retained versions, including paired chat ID and delivery status. GitHub Actions needs access to the key. Trust only reviewed changes to main and restrict write access. The browser does not save the key or plaintext journal. Clear the clipboard after setup. Telegram receives readable messages.

A definite Telegram rejection stays queued for a later run. A timeout or interrupted send remains unknown to avoid an automatic duplicate. Review history if an alert is missing. A second chat or a different bot cannot silently replace the original pairing.

Remove the bot token secret to pause delivery, or remove the history key secret to pause all processing. Keep an offline copy. Restore the original key to resume. A wrong key or failed read stops the writer without overwriting existing ciphertext. Replacing a key cannot unlock an older ledger. Do not delete the branch to troubleshoot.
