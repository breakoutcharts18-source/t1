import {keys} from '../../ui/paper/lock.mjs';
import {advance,empty} from './books.mjs';
import {sources,paperHistories,triggerSources} from './source.mjs';
import {connect,LedgerOpenError} from './store.mjs';
import {telegram,pair} from './telegram.mjs';
import {checkChannel,deliverySummary} from './channel.mjs';
import {observeTriggers} from './triggers.mjs';
import {readFileSync} from 'node:fs';
import {matches,notifyScreens} from './screens.mjs';

function logDeliveryCounts(state) {
  const c=deliverySummary(state);
  console.log(`Delivery counts: sent=${c.sent} queued=${c.queued} unknown=${c.unknown} rejected=${c.rejected}`);
  if (c.unknown>0) {
    console.error('::warning title=T1 Telegram ambiguous receipt::One or more outbound alerts are in unknown delivery state; inspect private paper status before resending.');
  }
}

const now = Date.now();
// Only fixed guidance can reach public Actions logs. Never interpolate inputs,
// exception text, Git output, Telegram responses or decrypted journal data.
let help = 'Unable to check the published T1 snapshots. Retry after the next Pages update.';
async function run() {
  if (process.argv.includes('--probe')) {
    // Check formats even between market close and the next publication.
    const state = empty(now);
    const input = await sources(state,now,{probe:true});
    advance(state,input,now);
    console.log('Published dates',input.radar?.latest,input.swing?.lastDate,input.picks?.session_date);
    console.log('Validation',state.status);
    if (state.events.length || !input.radar?.latest || !input.swing?.portFiltered || !input.picks?.schema)
      throw Error('feed');
    return;
  }
  if (!process.env.T1_PAPER_KEY) {
    console.log('Paper tracking is off. Configure T1_PAPER_KEY in repository Actions secrets to start.');
    return;
  }
  const screensOnly=process.argv[2]==='--screens';
  const triggersOnly=process.argv[2]==='--triggers';
  let alerts;
  if (screensOnly) {
    help='Cannot validate the intraday report. No alerts sent.';
    alerts=matches(JSON.parse(readFileSync(process.argv[3],'utf8')),now);
    if (!alerts.length) return;
  }
  help = 'Cannot initialise the history key. Check the Node.js runtime.';
  let key;
  try {
    key = await keys(process.env.T1_PAPER_KEY.trim());
  } catch (error) {
    if (error.message === 'key') {
      help = 'Invalid T1_PAPER_KEY format. Save only the original 43-character history key using Copy key. The pairing command is for Telegram only. No history was changed.';
    }
    throw error;
  }
  const bot = telegram(process.env.T1_PAPER_BOT_TOKEN?.trim());
  delete process.env.T1_PAPER_KEY;
  delete process.env.T1_PAPER_BOT_TOKEN;
  help = 'Cannot read paper-data. Check GitHub access and branch integrity, then retry. Keep the original key.';
  const {state,save} = await connect(key.aes,now);
  const persist = async current => {
    help = 'Cannot save the encrypted journal. Check Actions contents write access and paper-data branch rules. Keep the original key.';
    await save(current);
    help = 'Delivery was interrupted. Check private history before retrying.';
  };
  if (screensOnly) {
    help='Intraday delivery was interrupted. Check the private journal.';
    // A scan may neither pair a new owner nor advance either paper portfolio.
    if (await checkChannel(state,bot,persist,Date.now(),{screensOnly:true}))
      await notifyScreens(state,bot,persist,alerts);
    console.log('Intraday check complete. View private status in T1.');
    return;
  }
  if (triggersOnly) {
    help='Live trigger check was interrupted. Check the private journal.';
    const before=JSON.stringify(state);
    await pair(state,bot,key.command,now);
    const data=await triggerSources(Date.now());
    observeTriggers(state,data,Date.now());
    if (JSON.stringify(state)!==before) await persist(state);
    await checkChannel(state,bot,persist,Date.now(),{history:paperHistories(null)});
    logDeliveryCounts(state);
    console.log('Live trigger check complete. Delayed observations only; no fills or orders.');
    return;
  }
  if (process.argv[2]==='--op-test') {
    help='Operational Telegram smoke test could not finish.';
    if (!(await checkChannel(state,bot,persist,Date.now(),{verifyOnly:true}))) {
      console.log('Channel verification did not pass; no op-test sent.');
      return;
    }
    const dest=state.telegram?.channel;
    const lastMs=Date.parse(state.lastOpTestAt||'');
    if (Number.isFinite(lastMs) && Date.now()-lastMs<3600*1000) {
      console.log('Operational test already sent within the last hour; skipping duplicate.');
      return;
    }
    const text='[T1 OPERATIONAL TEST — NOT A TRADING SIGNAL]\nAlert pipeline check completed.\nNo trade recommendation, quantity, balance, P&L, or strategy rules included.';
    const res=await bot.post('sendMessage',{chat_id:dest.chat,protect_content:true,text,link_preview_options:{is_disabled:true}});
    const msgId=res?.result?.message_id ?? res?.message_id;
    const delivered=Boolean(res?.ok || Number.isSafeInteger(msgId));
    if (delivered) {
      state.lastOpTestAt=new Date(Date.now()).toISOString();
      await persist(state);
    }
    console.log(`Operational test dispatched: ok=${delivered} messageId=${msgId ?? 'none'}`);
    return;
  }
  help = 'Telegram setup could not finish. Check your dedicated bot and retry.';
  await pair(state,bot,key.command,now);
  const previous = JSON.stringify(state);
  let input;
  try {
    input=await sources(state,now);
    advance(state,input,now);
  }
  catch { state.status = {swing:'Data unavailable',alpha:'Data unavailable'}; }
  if (!state.updated || JSON.stringify(state) !== previous) state.updated = new Date(now).toISOString();
  await persist(state);
  await checkChannel(state,bot,persist,Date.now(),{history:paperHistories(input)});
  logDeliveryCounts(state);
  console.log('Paper check complete. View private status in T1.');
}
run().catch(error => {
  if (error instanceof LedgerOpenError)
    help = 'Cannot unlock existing history. Restore the original T1_PAPER_KEY and verify ledger integrity. Do not delete paper-data.';
  console.error('::error title=T1 paper check stopped::'+help);
  process.exitCode = 1;
});
