// Dedicated bot. No incoming command can trade or change an already paired ID.
const botId = token => /^(\d{5,16}):[\w-]{20,100}$/.exec(token || '')?.[1];
const windowMs = 24*3600*1000;
export function telegram(token, request=fetch) {
  const id = botId(token);
  async function post(method, payload, photos=[]) {
    if (!id) return null;
    // The owner's positive private ID is only used for command authentication.
    if (method.startsWith('send') && !(Number.isSafeInteger(payload.chat_id) && payload.chat_id<0)) return null;
    try {
      let body=JSON.stringify(payload), headers={'Content-Type':'application/json'};
      if (photos.length) {
        if (photos.length>10 || method!==(photos.length===1?'sendPhoto':'sendMediaGroup')) return null;
        body=new FormData();
        headers={};
        for (const [key,value] of Object.entries(payload)) body.set(key,String(value));
        if (photos.length>1) {
          body.delete('caption');
          body.set('media',JSON.stringify(photos.map((_,i)=>({type:'photo',media:'attach://chart'+i,
            ...(i===0?{caption:payload.caption}:{})}))));
        }
        photos.forEach((bytes,i)=>body.set(photos.length===1?'photo':'chart'+i,
          new Blob([bytes],{type:'image/png'}),'t1-'+i+'.png'));
      }
      const res = await request('https://api.telegram.org/bot'+token+'/'+method,{
        method:'POST',headers,body,
        redirect:'error',signal:AbortSignal.timeout(12000)
      });
      const json = await res.json();
      if (res.ok && json?.ok === true) return {result:json.result};
      if (json?.ok === false && [400,401,403,429].includes(json.error_code)) {
        return {code:json.error_code,retry:Math.max(60,Number(json.parameters?.retry_after)||300)};
      }
    } catch { /* Unknown outcome. Never print token-bearing URLs or response bodies. */ }
    return null;
  }
  return {id,post};
}

export async function pair(state, bot, command, now) {
  const t = state.telegram;
  if (!bot.id) { t.status = 'Bot secret missing or invalid'; return; }
  if (t.chat) {
    t.status = t.bot === bot.id ? 'Paired' : 'Bot ID changed · delivery paused';
    return;
  }
  const res = await bot.post('getUpdates',{offset:-1,limit:1,timeout:0,allowed_updates:['message']});
  if (!Array.isArray(res?.result)) { t.status = 'Cannot check bot · verify token and webhook'; return; }
  const m = res.result.at(-1)?.message;
  const age = now - m?.date*1000;
  if (!(m?.chat?.type === 'private' && Number.isSafeInteger(m.chat.id) && m.chat.id > 0 &&
        m.chat.id === m.from?.id && !m.from.is_bot && !m.forward_origin && m.text === command &&
        age >= 0 && age <= windowMs)) {
    t.status = 'Waiting for private pairing command';
    return;
  }
  Object.assign(t,{chat:m.chat.id,bot:bot.id,status:'Paired',pairedAt:now});
}
