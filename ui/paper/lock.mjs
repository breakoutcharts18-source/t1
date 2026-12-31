// Shared by the isolated Pages reader and the Actions writer. No storage or networking.
const utf8 = new TextEncoder();
const bytes = s => utf8.encode(s);
const domain = 'breakoutcharts18-source/t1/paper/v1';
const asText = a => btoa(String.fromCharCode(...a)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/, '');
const random = n => crypto.getRandomValues(new Uint8Array(n));
export const generateKey = () => asText(random(32));

export async function keys(secret) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(secret)) throw Error('key');
  const raw = Uint8Array.from(atob(secret.replaceAll('-','+').replaceAll('_','/')+'='), c => c.charCodeAt(0));
  if (raw.length !== 32 || asText(raw) !== secret) throw Error('key');
  const master = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey','deriveBits']);
  raw.fill(0);
  const context = purpose => ({name:'HKDF', hash:'SHA-256', salt:bytes(domain), info:bytes(purpose)});
  const aes = await crypto.subtle.deriveKey(context('history'), master, {name:'AES-GCM',length:256}, false, ['encrypt','decrypt']);
  const pairing = await crypto.subtle.deriveBits(context('private telegram pairing'), master, 128);
  return {aes, command:'/start t1_'+asText(new Uint8Array(pairing))};
}
const params = iv => ({name:'AES-GCM', iv, additionalData:bytes(domain)});
export async function seal(state, aes) {
  const iv = random(12);
  const payload = await crypto.subtle.encrypt(params(iv),aes,bytes(JSON.stringify(state)));
  const packet = new Uint8Array(12+payload.byteLength);
  packet.set(iv);
  packet.set(new Uint8Array(payload),12);
  return packet;
}
export async function unseal(packet, aes) {
  const data = await crypto.subtle.decrypt(params(packet.slice(0,12)),aes,packet.slice(12));
  const result = JSON.parse(new TextDecoder().decode(data));
  if (result.schema !== 1 || !Array.isArray(result.events) || !result.alpha || !result.swing) throw Error('version');
  return result;
}
