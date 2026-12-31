import {keys} from '../../ui/paper/lock.mjs';
import {advance,empty} from './books.mjs';
import {sources} from './source.mjs';
import {connect,LedgerOpenError} from './store.mjs';
import {telegram,pair,deliver} from './telegram.mjs';
import {checkGroup} from './group.mjs';
import {readFileSync} from 'node:fs';
import {matches,notifyScreens} from './screens.mjs';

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
    await checkGroup(state,bot,persist,Date.now(),{screensOnly:true});
    await notifyScreens(state,bot,persist,alerts);
    console.log('Intraday check complete. View private status in T1.');
    return;
  }
  help = 'Telegram setup could not finish. Check your dedicated bot and retry.';
  await pair(state,bot,key.command,now);
  const previous = JSON.stringify(state);
  try { advance(state,await sources(state,now),now); }
  catch { state.status = {swing:'Data unavailable',alpha:'Data unavailable'}; }
  if (!state.updated || JSON.stringify(state) !== previous) state.updated = new Date(now).toISOString();
  await persist(state);
  await deliver(state,bot,persist,now);
  // Finish private processing first. A new group starts after this batch.
  await checkGroup(state,bot,persist,Date.now());
  console.log('Paper check complete. View private status in T1.');
}
run().catch(error => {
  if (error instanceof LedgerOpenError)
    help = 'Cannot unlock existing history. Restore the original T1_PAPER_KEY and verify ledger integrity. Do not delete paper-data.';
  console.error('::error title=T1 paper check stopped::'+help);
  process.exitCode = 1;
});
