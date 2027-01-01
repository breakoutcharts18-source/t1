# T1 private paper trades

Open [Private paper trades](https://breakoutcharts18-source.github.io/t1/paper/) from either lab or All Tools. The owner sets this up once. This tracker has no broker connection, wallet, order endpoint or access to browser portfolios.

## Start

1. Generate a history key on that page and store a copy in a password manager. Keep the page open. It locks after ten idle minutes.
2. Create a dedicated Telegram bot with [BotFather](https://t.me/BotFather) using `/newbot`. Do not use a bot connected to another webhook or polling service.
3. In [Actions secrets](https://github.com/breakoutcharts18-source/t1/settings/secrets/actions) add two repository secrets. Put the 43-character key in `T1_PAPER_KEY` and the token in `T1_PAPER_BOT_TOKEN`. Never paste them into a GitHub issue, workflow input or Telegram message.
4. Send the page’s pairing command privately to your own bot. Keep that command private. The bot accepts only a matching private message from the sender's own chat, sent within 24 hours. Use the command as your last message before the first check.
5. Run [T1 private paper trades](https://github.com/breakoutcharts18-source/t1/actions/workflows/paper.yml) on main. Unlock the journal with the original key to check pairing status. The private chat only accepts commands. If setup times out, run the workflow with the key configured, unlock the new journal and send the command shown there. Run once more.

## Connect one Telegram channel

1. Make the dedicated bot an administrator in your public channel with **Post Messages** permission. The paired owner must also be the creator or an administrator with permission to post.
2. Send `/t1channel @ChannelUsername` privately to the bot from your paired account. Replace the handle with the channel’s actual public username. Never send your pairing command, key or token to a channel.
3. Wait for the next check or run **T1 private paper trades** on main. The channel receives a single connection notice. Future Swing/ALPHA paper events and observed entry triggers, plus fresh intraday matches, are eligible. The journal records delivery status. Trigger messages include the lab, symbol, observed price, and reference stop when available. Quantities, net results, strategy notes and portfolio history stay private.
4. Send `/t1unlink` privately to disconnect before changing channels. T1 checks the command queue before any delivery. Removing the bot from the channel immediately removes its posting access.

T1 uses Telegram’s numeric channel ID after verification. A username transfer cannot redirect alerts. A failed check, unprocessed commands, an unverified channel or revoked posting permission pauses alerts. Commands expire after 24 hours. The private chat is for control only. Group commands are ignored, including old link requests. Existing private and group queues are retired without replay. The journal and owner pairing remain intact.

## Intraday screen alerts

The linked channel receives [intraday charts](INTRADAY.md#telegram-charts) by default. Send `/t1screensoff` or `/t1screenson` to the bot privately to change chart alerts without changing paper alerts. No other chat receives a fallback. Lost acknowledgements stay unknown to avoid duplicate messages. A definite rejection can be retried only while the same first signal remains fresh. No local installation is required.

## Live entry-trigger observations

The Intraday pivot scans workflow checks Alpha and Swing entry levels during the NSE session, about every five minutes. It fetches the latest candidate prices from Yahoo Finance Spark and sends a Telegram observation when a fresh quote crosses the level without exceeding the lab's 3% chase limit. Quotes older than six minutes, outside market hours, on the wrong session, or beyond the chase limit are ignored. Messages say **Delayed quote observation · not a fill**: these alerts do not confirm a paper fill or place an order.

No separate market-data secret is needed for this Yahoo-based observation mode. It is not guaranteed real-time: GitHub can delay or skip a scheduled run, and Yahoo data may itself be delayed. For true real-time or tick-level alerts, use a market-data or broker feed you are licensed and authorized to access; that provider needs a supported feed integration before its credentials can be configured. Do not put broker credentials in Actions until that integration exists.

## Daily trade charts

Confirmed Swing Lab and ALPHA Lab paper BUY and SELL alerts include a 1D candlestick chart in the linked channel. T1 sends these after the end-of-day data confirms the simulated trade. A chart shows up to 50 trading sessions ending on the trade date, even if a lab reports the trade later. It uses the same data release as the confirmation.

The amber line marks the simulated entry or exit price. The chart also shows the daily close, volume, the 20-session moving average when available and the initial stop on buys when known. Holdings, quantities, P&L and strategy notes stay private.

T1 groups simultaneous trades into albums. If matching candles are unavailable, chart rendering fails or Telegram explicitly rejects a photo, T1 can still send the text alert to the same channel. The private journal records the delivery format. Unconfirmed sends are never replayed automatically. Intraday alert settings have no effect on daily trade charts.

## What the history means

- A separate forward journal starts on the first configured check. Earlier browser history stays on its original device. No retroactive notifications are sent for old trades. Events before pairing remain history only.
- Swing follows the published, market-filtered simulation. Existing holdings are marked carried. A later exit requires its explicit matching fill, which the simulation can publish in a subsequent session. Revisions, missing positions and strategy changes can leave a holding unverified. Inspect the lab before relying on it.
- ALPHA uses the paper monitor, allocation and delivery costs from this repository. New orders need a confirmed signal observed before the next open. A later completed OHLCV bar verifies that open. A missing session, unusable candle, gap beyond the chase limit, stop breach at the open or failed risk check can prevent entry. The close, invalidation, trailing stop, trend and time rules govern exits. Unavailable optional research inputs and the independent start date can produce differences from an existing browser simulation.
- Results group closed forward positions by strategy and entry context. Swing uses the prior market trend filter. ALPHA uses the signal-day regime. Compare sample counts before interpreting returns. Small or missing samples do not establish an edge.
- Successful T1 data refreshes trigger checks. Weekday catch-ups and manual runs also check the same feeds. Delayed quotes can mark existing holdings while fresh. No delayed quote, screener match or watchlist item generates a fill. A live trigger observation can precede the later EOD paper-trade confirmation; a missed publication can mean a missed trade.

## Privacy and recovery

The public paper-data branch contains only an encrypted ledger. Commit times and file sizes are visible. The key unlocks all retained versions, including owner and channel IDs and delivery status. GitHub Actions needs access to the key. Trust only reviewed changes to main and restrict write access. The browser does not save the key or plaintext journal. Clear the clipboard after setup. Telegram receives readable messages.

A definite Telegram rejection stays queued for a later run. A timeout or interrupted send remains unknown to avoid an automatic duplicate. Review history if an alert is missing. A second chat or a different bot cannot silently replace the original pairing.

Remove the bot token secret to pause delivery, or remove the history key secret to pause all processing. Keep an offline copy. Restore the original key to resume. A wrong key or failed read stops the writer without overwriting existing ciphertext. Replacing a key cannot unlock an older ledger. Do not delete the branch to troubleshoot.
