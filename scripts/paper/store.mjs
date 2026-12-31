import {execFileSync} from 'node:child_process';
import {seal,unseal} from '../../ui/paper/lock.mjs';
import {empty} from './books.mjs';

const ref = 'refs/heads/paper-data';
export class LedgerOpenError extends Error {}
export function gitRunner(cwd=process.cwd()) {
  // Actions checkout supplies repo-local credentials. No bot token or history key in git.
  const env = {...process.env,GIT_TERMINAL_PROMPT:'0',GIT_AUTHOR_NAME:'github-actions[bot]',
    GIT_AUTHOR_EMAIL:'41898282+github-actions[bot]@users.noreply.github.com'};
  delete env.T1_PAPER_KEY;
  delete env.T1_PAPER_BOT_TOKEN;
  env.GIT_COMMITTER_NAME = env.GIT_AUTHOR_NAME;
  env.GIT_COMMITTER_EMAIL = env.GIT_AUTHOR_EMAIL;
  return (args,input) => execFileSync('git',args,{input,env,cwd,stdio:['pipe','pipe','pipe'],timeout:45000,maxBuffer:32*1024*1024});
}

export async function connect(aes,now,git=gitRunner()) {
  const run = (args,input) => git(args,input).toString().trim();
  let parent;
  try { parent = run(['ls-remote','--exit-code','--heads','origin',ref]).split(/\s/)[0]; }
  catch (err) { if (err.status !== 2) throw err; } // 2 alone means no matching ref
  let state;
  if (parent) {
    run(['fetch','--no-tags','--depth=1','origin',ref]);
    if (run(['rev-parse','FETCH_HEAD']) !== parent) throw Error('concurrent write');
    const packet = git(['show',parent+':ledger.bin']);
    try { state = await unseal(packet,aes); }
    catch { throw new LedgerOpenError(); }
  } else state = empty(now);
  let prior = parent && JSON.stringify(state);
  async function save(current) {
    const json = JSON.stringify(current);
    if (prior === json) return;
    const blob = run(['hash-object','-w','--stdin'],await seal(current,aes));
    const tree = run(['mktree'],'100644 blob '+blob+'\tledger.bin\n');
    const commit = run(['commit-tree',tree,...(parent ? ['-p',parent] : []),'-m','Update encrypted T1 history']);
    run(['push','origin',commit+':'+ref]);
    parent = commit;
    prior = json;
  }
  return {state,save};
}
