// One optional destination, controlled by the Telegram user paired in private.
// No group can claim the private chat or access its existing trades.
import {sendBatch} from './telegram.mjs';

const dayMs = 86400000;
const groupChat = chat => ['group','supergroup'].includes(chat?.type) &&
  Number.isSafeInteger(chat.id) && chat.id < 0;
const exitReasons = new Set(['Stop','Stop Hit','BE/Trail','Gap','EMA20','SMA5','Early Fail 3D',
  'Failed BO / Invalidated','BE Trail Stop (+1.5R)','SMA20 Trend Exit','20D Time Exit','Target']);

function groupText(e) {
  // Explicit public fields only. Never reuse the private formatter or arbitrary notes.
  const lines = ['PAPER '+e.side+' · '+e.lab+' · '+e.symbol, e.day+' · ₹'+e.price.toFixed(2)];
  if (e.side === 'BUY' && Number.isFinite(e.stop) && e.stop > 0) lines.push('Initial stop ₹'+e.stop.toFixed(2));
  if (e.side === 'SELL') {
    const known = exitReasons.has(e.reason) || /^\d{1,3}(?:R Target|D Time)$/.test(e.reason);
    lines.push(known ? e.reason : 'Strategy exit');
  }
  return lines.join('\n');
}

function removeGroup(t) {
  delete t.group;
  t.groupStatus = 'Disconnected';
}

function handleUpdate(state,u,me,now) {
  const t = state.telegram;
  const change = u.my_chat_member;
  if (t.group && change?.chat?.id === t.group.chat &&
      String(change.new_chat_member?.user?.id) === t.bot &&
      ['kicked','left'].includes(change.new_chat_member.status)) {
    removeGroup(t);
    return;
  }
  const m = u.message;
  if (t.group && m?.chat?.id === t.group.chat && m.migrate_to_chat_id) {
    removeGroup(t);
    return;
  }
  if (m?.from?.id !== t.chat || m.from.is_bot || m.sender_chat || m.forward_origin ||
      m.forward_date || m.via_bot || m.is_automatic_forward || m.edit_date ||
      !Number.isSafeInteger(m.date) || m.date*1000 < now-dayMs || m.date*1000 > now ||
      m.date*1000 < (t.pairedAt || Date.parse(state.since))) return;

  const cmd = String(m.text || '').trim().toLowerCase();
  const suffix = '@'+me.username.toLowerCase();
  const privateChat = m.chat?.type === 'private' && m.chat.id === t.chat;
  const here = privateChat ? t : groupChat(m.chat) && t.group?.chat===m.chat.id &&
    t.group.topic===(m.is_topic_message ? m.message_thread_id : null) ? t.group : null;
  for (const [command,enabled] of [['/t1screenson',true],['/t1screensoff',false]]) {
    if (here && ((privateChat && cmd===command) || cmd===command+suffix)) {
      here.screensEnabled=enabled;
      here.screensSince=m.date*1000;
      return;
    }
  }
  if ((privateChat && (cmd === '/t1unlink' || cmd === '/t1unlink'+suffix)) ||
      (groupChat(m.chat) && t.group?.chat === m.chat.id && cmd === '/t1unlink'+suffix)) {
    removeGroup(t);
    return;
  }
  if (!groupChat(m.chat) || cmd !== '/t1link'+suffix) return;
  const topic = m.is_topic_message ? m.message_thread_id : null;
  if (m.is_topic_message && (!Number.isSafeInteger(topic) || topic < 1)) return;
  if (t.group) {
    if (t.group.chat !== m.chat.id || t.group.topic !== topic) {
      t.groupStatus = 'Already linked elsewhere. Unlink first.';
      return;
    }
    if (!t.group.blocked && t.group.welcome !== 'unknown') return;
  }
  t.group = {chat:m.chat.id,topic,title:String(m.chat.title || 'Telegram group').slice(0,120),
    first:state.events.length,day:new Date(m.date*1000+330*60000).toISOString().slice(0,10),
    welcome:'queued',screensEnabled:false};
  delete t.groupStatus;
}

export async function checkGroup(state,bot,save,now,{screensOnly=false}={}) {
  const t = state.telegram;
  if (!bot.id || bot.id !== t.bot || !Number.isSafeInteger(t.chat) || t.chat <= 0 ||
      t.status !== 'Paired') return;
  // If an unlink may be waiting, pause only the group. Read at most one page
  // per check and persist the cursor before Telegram acknowledges the next page.
  const offset = t.cursorAt && now-t.cursorAt < 6*dayMs ? t.nextUpdate : undefined;
  const poll = await bot.post('getUpdates',{offset,limit:100,timeout:0,allowed_updates:['message','my_chat_member']});
  const updates = poll?.result;
  if (!Array.isArray(updates)) {
    t.groupCheck = 'Group check unavailable · delivery paused';
    await save(state);
    return;
  }
  if (updates.length || !t.username) {
    const me = (await bot.post('getMe',{}))?.result;
    if (!me?.is_bot || String(me.id) !== bot.id || !/^[A-Za-z0-9_]{3,32}$/.test(me.username || '')) {
      t.groupCheck = 'Bot identity unavailable · group delivery paused';
      await save(state);
      return;
    }
    t.username = me.username;
    let cursor = offset || 0;
    for (const u of updates) {
      if (!Number.isSafeInteger(u?.update_id) || u.update_id < cursor) continue;
      handleUpdate(state,u,me,now);
      cursor = u.update_id+1;
    }
    if (cursor !== (offset || 0)) {
      t.nextUpdate = cursor;
      t.cursorAt = now;
    }
  }
  delete t.groupCheck;
  if (updates.length === 100) t.groupCheck = 'Checking remaining commands · group delivery paused';
  const group = t.group;
  if (screensOnly || !group || group.blocked || t.groupCheck || !Number.isSafeInteger(group.first) ||
      group.first < 0 || !Number.isSafeInteger(group.chat) || group.chat >= 0) {
    await save(state);
    return;
  }
  const events = state.events.slice(group.first).filter(e=>e.day >= group.day);
  for (const e of events) e.groupDelivery ??= 'queued';
  await save(state);
  if (group.welcome === 'unknown') return;
  await sendBatch(state,bot,save,now,group,events,'groupDelivery',groupText,
    'T1 connected · New simulated BUY and SELL alerts will appear here.');
}
