import {keys} from '../../ui/paper/lock.mjs';
import {advance,empty} from './books.mjs';
import {sources} from './source.mjs';
import {connect} from './store.mjs';
import {telegram,pair,deliver} from './telegram.mjs';

const now = Date.now();
async function run() {
  if (process.argv.includes('--probe')) {
    // Public snapshots, no secrets, persistent writes, or messages.
    const state = empty(now);
    const input = await sources(state,now);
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
  const key = await keys(process.env.T1_PAPER_KEY);
  const bot = telegram(process.env.T1_PAPER_BOT_TOKEN);
  delete process.env.T1_PAPER_KEY;
  delete process.env.T1_PAPER_BOT_TOKEN;
  const {state,save} = await connect(key.aes,now);
  await pair(state,bot,key.command,now);
  const previous = JSON.stringify(state);
  try { advance(state,await sources(state,now),now); }
  catch { state.status = {swing:'Data unavailable',alpha:'Data unavailable'}; }
  if (!state.updated || JSON.stringify(state) !== previous) state.updated = new Date(now).toISOString();
  await save(state);
  await deliver(state,bot,save,now);
  console.log('Paper check complete. View private status in T1.');
}
run().catch(() => {
  // Never log exceptions from git, Telegram or the private ledger.
  console.error('Paper check stopped. Verify the original key, ledger integrity, published feeds and Actions write access. Do not reset history.');
  process.exitCode = 1;
});
