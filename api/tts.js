// Vinnie's studio voice: GET /api/tts?t=<one sentence>  ->  mp3
// Every sentence is made once, then served from Vercel's edge cache and our own database forever after,
// so repeated lines (rules, night calls) cost nothing. New lines are capped per device and per day.
import { createHash } from 'node:crypto';
import { r, configured } from './_store.js';
import SCRIPT from './_script.js';
const FIXED = new Set(SCRIPT);

const KEY = () => process.env.OPENAI_API_KEY || process.env.openai_api_key || '';
const DAILY_CHARS = 60000;   // about an hour of new speech a day, a hard ceiling on cost
const MODEL = 'gpt-4o-mini-tts';
const DIRECTION = `Voice: Vinnie, the narrator of a 1940s radio crime show. Low, gravelly, smoky, with a hint of old New York.
Tone: wry and conspiratorial, a little menacing but always playful, like he knows a secret and is enjoying it.
Pacing: measured and theatrical, with small dramatic pauses before names and reveals. Never rushed.
Delivery: an old-time radio announcer leaning into the microphone.`;
const WISEGUY = `Voice: Vinnie, an Italian-American mob narrator from 1950s New York. A thick Italian-American accent: dropped endings, warm rolling vowels, Brooklyn and Little Italy.
Tone: a charming wiseguy telling a story at the back table of a restaurant. Friendly on the surface, dangerous underneath, enjoying every secret.
Pacing: unhurried and theatrical, with dramatic pauses before names and reveals.
Delivery: low and gravelly, like he is leaning across the table toward you.`;
// voice styles: the game uses STYLE; the others can be previewed at /voice.html before switching
const STYLES = { noir: ['onyx', DIRECTION], wiseguy: ['onyx', WISEGUY], wiseguy2: ['ash', WISEGUY] };
const STYLE = 'noir';
let VOICE = STYLES[STYLE][0], DIR = STYLES[STYLE][1];

export default async function handler(req, res) {
  const q = req.query || {}, text = String(q.t || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  if (q.on !== undefined) return json(res, 200, { on: !!KEY() });
  if (q.warm !== undefined) { VOICE = STYLES[STYLE][0]; DIR = STYLES[STYLE][1]; return warm(res, +q.warm || 0); }
  if (!text) return json(res, 400, { error: 'Nothing to say.' });
  const st = STYLES[q.s] ? q.s : STYLE; VOICE = STYLES[st][0]; DIR = STYLES[st][1];
  if (!KEY()) return json(res, 503, { error: 'The studio voice is not set up.' });
  const id = idOf(text);
  try {
    // made before? serve it from our own store
    if (configured()) {
      const hit = await r('GET', 'mn:tts:' + id);
      if (hit) return mp3(res, Buffer.from(hit, 'base64'));
      const ip = String(req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || 'x').split(',')[0].trim();
      const hk = `mn:ttsip:${ip}:${new Date().toISOString().slice(0, 13)}`, dk = 'mn:ttsday:' + new Date().toISOString().slice(0, 10);
      const n = await r('INCR', hk); if (n === 1) await r('EXPIRE', hk, 3700);
      if (n > 500) return json(res, 429, { error: 'Too many new lines for now.' });
      const chars = await r('INCRBY', dk, text.length); if (+chars === text.length) await r('EXPIRE', dk, 2 * 86400);
      if (+chars > DAILY_CHARS) return json(res, 429, { error: 'The studio is closed for the day.' });
    }
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), 15000);
    const up = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST', signal: ac.signal,
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + KEY() },
      body: JSON.stringify({ model: MODEL, voice: VOICE, input: text, instructions: DIR, response_format: 'mp3' }),
    }).finally(() => clearTimeout(t));
    if (!up.ok) { const msg = (await up.text()).slice(0, 200); console.error('tts', up.status, msg); return json(res, 502, { error: 'The studio voice failed.', why: `${up.status} ${msg}` }); }
    const buf = Buffer.from(await up.arrayBuffer());
    await keep(id, text, buf);
    return mp3(res, buf);
  } catch (e) {
    console.error('tts', e.message);
    return json(res, 502, { error: 'The studio voice failed.', why: e.name === 'AbortError' ? 'timeout' : e.message });
  }
}
const idOf = text => createHash('sha1').update(VOICE + '|' + DIR + '|' + text).digest('hex');
async function make(text) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 20000);
  try {
    const up = await fetch('https://api.openai.com/v1/audio/speech', { method: 'POST', signal: ac.signal, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + KEY() }, body: JSON.stringify({ model: MODEL, voice: VOICE, input: text, instructions: DIR, response_format: 'mp3' }) });
    if (!up.ok) throw new Error(`${up.status} ${(await up.text()).slice(0, 160)}`);
    return Buffer.from(await up.arrayBuffer());
  } finally { clearTimeout(t); }
}
async function keep(id, text, buf) {
  if (!configured() || buf.length >= 700000) return;
  if (FIXED.has(text)) await r('SET', 'mn:tts:' + id, buf.toString('base64'));          // standard lines never expire
  else await r('SET', 'mn:tts:' + id, buf.toString('base64'), 'EX', 180 * 86400);
}
// record the standard script ahead of time, a batch per call: /api/tts?warm=<start>
async function warm(res, from) {
  if (!KEY() || !configured()) return json(res, 503, { error: 'Not set up.' });
  const batch = SCRIPT.slice(from, from + 12), out = { from, total: SCRIPT.length, made: 0, had: 0, failed: [] };
  await Promise.all(batch.map(async text => {
    const id = idOf(text);
    if (await r('EXISTS', 'mn:tts:' + id)) { await r('PERSIST', 'mn:tts:' + id); out.had++; return; }
    try { await keep(id, text, await make(text)); out.made++; } catch (e) { out.failed.push(e.message.slice(0, 80)); }
  }));
  out.next = from + batch.length < SCRIPT.length ? from + batch.length : null;
  return json(res, 200, out);
}
function mp3(res, buf) {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Cache-Control', 'public, max-age=31536000, s-maxage=31536000, immutable');
  res.end(buf);
}
function json(res, code, obj) { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(obj)); }
