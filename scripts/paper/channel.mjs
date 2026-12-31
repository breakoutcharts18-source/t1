// The paired Telegram user is the controller. There is one outbound channel.
// Never turn an incoming chat ID, a group, or a forwarded post into a destination.
const dayMs=86400000;
const verified=new WeakMap();
const handle=/^@[a-z0-9_]{4,32}$/;
const paired=(t,bot)=>bot.id && bot.id===t.bot && t.status==='Paired' &&
  Number.isSafeInteger(t.chat) && t.chat>0;
const idOK=id=>Number.isSafeInteger(id) && id<0;
const canPost=m=>m?.status==='administrator' && m.can_post_messages===true;
const exits=new Set(['Stop','Stop Hit','BE/Trail','Gap','EMA20','SMA5','Early Fail 3D',
  'Failed BO / Invalidated','BE Trail Stop (+1.5R)','SMA20 Trend Exit','20D Time Exit','Target']);

// A stored ID alone is insufficient. Each run verifies the live channel and both
// posting permissions, after reading any outstanding stop commands.
export function activeChannel(state,bot) {
  const t=state.telegram, dest=t.channel;
  if (paired(t,bot) && dest && !t.channelCheck && dest.type==='channel' &&
      idOK(dest.chat) && verified.get(t)===dest.chat && Number.isSafeInteger(dest.since) &&
      Number.isSafeInteger(dest.first) && dest.first>=0 && dest.first<=state.events.length)
    return dest;
}

function migrate(state) {
  const t=state.telegram;
  if (t.route==='channel-only') return;
  for (const key of ['group','groupStatus','groupCheck','welcome','retryAt','sentAt',
      'screens','screensSince','screensEnabled']) delete t[key];
  for (const e of state.events) {
    if (e.delivery==='queued') e.delivery='stopped';
    if (e.groupDelivery==='queued') e.groupDelivery='stopped';
  }
  t.route='channel-only';
}

function handleCommand(state,m,now) {
  const t=state.telegram;
  if (m?.chat?.type!=='private' || m.chat.id!==t.chat || m.from?.id!==t.chat ||
      m.from.is_bot || m.sender_chat || m.forward_origin || m.forward_date ||
      m.via_bot || m.is_automatic_forward || m.edit_date ||
      !Number.isSafeInteger(m.date) || m.date*1000<Math.max(now-dayMs,t.pairedAt||Date.parse(state.since)) ||
      m.date*1000>now) return;
  const command=String(m.text||'').trim().toLowerCase();
  if (command==='/t1unlink') {
    for (const e of state.events) if (e.channelDelivery==='queued') e.channelDelivery='stopped';
    delete t.channel;
    delete t.pendingChannel;
    delete t.channelNotice;
    return;
  }
  if (command==='/t1screenson' || command==='/t1screensoff') {
    if (t.channel) {
      t.channel.screensEnabled=command==='/t1screenson';
      t.channel.screensSince=m.date*1000;
    }
    return;
  }
  const target=/^\/t1channel\s+(@[a-z0-9_]{4,32})$/.exec(command)?.[1];
  if (!target) return;
  if (t.channel) {
    if (t.channel.handle!==target) t.channelNotice='Already linked. Send /t1unlink before switching.';
    return;
  }
  t.pendingChannel={handle:target,requested:m.date*1000};
}

function paperText(e) {
  // Only explicit public fields. No quantity, P&L, strategy, private notes or history.
  const lines=['PAPER '+e.side+' · '+e.lab+' · '+e.symbol,e.day+' · ₹'+e.price.toFixed(2)];
  if (e.side==='BUY' && Number.isFinite(e.stop) && e.stop>0) lines.push('Initial stop ₹'+e.stop.toFixed(2));
  if (e.side==='SELL') {
    const known=exits.has(e.reason) || /^\d{1,3}(?:R Target|D Time)$/.test(e.reason);
    lines.push(known?e.reason:'Strategy exit');
  }
  return lines.join('\n');
}

async function deliver(state,bot,save,now,screensOnly) {
  const dest=activeChannel(state,bot);
  if (!dest || dest.retryAt>now || !['queued','sent'].includes(dest.welcome)) return;
  const welcome=dest.welcome==='queued';
  const rows=[];
  let text=welcome ? 'T1 connected · Channel alerts enabled\nIntraday charts and simulated Swing and ALPHA entries and exits. No broker orders.'
    : 'T1 · End-of-day paper trades · IST\nDelayed confirmations · No broker orders';
  if (!welcome && !screensOnly) {
    for (const e of state.events.slice(dest.first)) {
      if (e.channelDelivery!=='queued' || e.day<dest.day) continue;
      const block='\n\n'+paperText(e);
      if (text.length+block.length>3800) break;
      rows.push(e);
      text+=block;
    }
  }
  if (!rows.length && !welcome) return;
  const set=value=>{
    if (welcome) dest.welcome=value;
    for (const e of rows) e.channelDelivery=value;
  };
  set('unknown');
  await save(state);
  const res=await bot.post('sendMessage',{chat_id:dest.chat,text,protect_content:true,
    link_preview_options:{is_disabled:true}});
  if (res?.result?.chat?.type==='channel' && res.result.chat.id===dest.chat && res.result.message_id>0) {
    set('sent');
    dest.sentAt=new Date(now).toISOString();
    delete dest.retryAt;
  } else if (res?.retry) {
    set('queued');
    dest.retryAt=now+res.retry*1000;
  }
  await save(state);
}

export async function checkChannel(state,bot,save,now,{screensOnly=false}={}) {
  const t=state.telegram;
  verified.delete(t);
  migrate(state);
  const pause=async reason=>{
    t.channelCheck=reason;
    await save(state);
    return false;
  };
  if (!paired(t,bot)) return pause('Controller pairing unavailable');
  const offset=t.cursorAt && now-t.cursorAt<6*dayMs?t.nextUpdate:undefined;
  const updates=(await bot.post('getUpdates',{offset,limit:100,timeout:0,allowed_updates:['message']}))?.result;
  if (!Array.isArray(updates)) return pause('Cannot check owner commands');
  let cursor=offset||0;
  for (const u of updates) {
    if (!Number.isSafeInteger(u?.update_id) || u.update_id<cursor) continue;
    handleCommand(state,u.message,now);
    cursor=u.update_id+1;
  }
  if (cursor!==(offset||0)) {
    t.nextUpdate=cursor;
    t.cursorAt=now;
  }
  if (updates.length===100) return pause('Checking remaining commands');
  if (t.pendingChannel && now-t.pendingChannel.requested>dayMs) delete t.pendingChannel;
  const request=t.pendingChannel;
  if (!t.channel && !request) return pause('Waiting for /t1channel @ChannelUsername');
  const pinned=t.channel?.chat ?? request?.id;
  if (pinned!==undefined && !idOK(pinned)) return pause('Invalid channel');
  if (!t.channel && !handle.test(request.handle)) return pause('Invalid channel username');
  const chat=(await bot.post('getChat',{chat_id:pinned??request.handle}))?.result;
  if (chat?.type!=='channel' || !idOK(chat.id) || (pinned!==undefined && chat.id!==pinned))
    return pause('Cannot verify Telegram channel. Check the username and bot access.');
  if (!t.channel) {
    const names=[chat.username,...(chat.active_usernames||[])].map(n=>'@'+String(n).toLowerCase());
    if (!names.includes(request.handle)) return pause('Channel username mismatch');
    request.id=chat.id;
  }
  const member=async id=>(await bot.post('getChatMember',{chat_id:chat.id,user_id:id}))?.result;
  const botMember=await member(Number(bot.id));
  if (String(botMember?.user?.id)!==bot.id || !botMember.user.is_bot || !canPost(botMember))
    return pause('Grant the bot Post Messages in the channel');
  const owner=await member(t.chat);
  if (owner?.user?.id!==t.chat || owner.user.is_bot || !(owner.status==='creator' || canPost(owner)))
    return pause('The paired account needs permission to post in this channel');
  if (!t.channel) {
    t.channel={type:'channel',chat:chat.id,handle:request.handle,since:now,
      first:state.events.length,day:new Date(now+330*60000).toISOString().slice(0,10),welcome:'queued'};
    delete t.pendingChannel;
  }
  t.channel.title=String(chat.title||'Telegram channel').slice(0,120);
  delete t.channelCheck;
  verified.set(t,chat.id);
  await save(state);
  await deliver(state,bot,save,now,screensOnly);
  return activeChannel(state,bot)?.welcome==='sent';
}
