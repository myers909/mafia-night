// Vinnie's studio voice: GET /api/tts?t=<one sentence>  ->  mp3
// Every sentence is made once, then served from Vercel's edge cache and our own database forever after,
// so repeated lines (rules, night calls) cost nothing. New lines are capped per device and per day.
import { createHash } from 'node:crypto';
import { r, configured } from './_store.js';

const KEY = () => process.env.OPENAI_API_KEY || process.env.openai_api_key || '';
const DAILY_CHARS = 60000;   // about an hour of new speech a day, a hard ceiling on cost
const VOICE = 'onyx', MODEL = 'gpt-4o-mini-tts';
const DIRECTION = `Voice: Vinnie, the narrator of a 1940s radio crime show. Low, gravelly, smoky, with a hint of old New York.
Tone: wry and conspiratorial, a little menacing but always playful, like he knows a secret and is enjoying it.
Pacing: measured and theatrical, with small dramatic pauses before names and reveals. Never rushed.
Delivery: an old-time radio announcer leaning into the microphone.`;

export default async function handler(req, res) {
  const q = req.query || {}, text = String(q.t || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  if (q.on !== undefined) return json(res, 200, { on: !!KEY() });
  if (!text) return json(res, 400, { error: 'Nothing to say.' });
  if (!KEY()) return json(res, 503, { error: 'The studio voice is not set up.' });
  const id = createHash('sha1').update(VOICE + '|' + DIRECTION + '|' + text).digest('hex');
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
      body: JSON.stringify({ model: MODEL, voice: VOICE, input: text, instructions: DIRECTION, response_format: 'mp3' }),
    }).finally(() => clearTimeout(t));
    if (!up.ok) { const msg = (await up.text()).slice(0, 200); console.error('tts', up.status, msg); return json(res, 502, { error: 'The studio voice failed.', why: `${up.status} ${msg}` }); }
    const buf = Buffer.from(await up.arrayBuffer());
    if (configured() && buf.length < 700000) await r('SET', 'mn:tts:' + id, buf.toString('base64'), 'EX', 180 * 86400);
    return mp3(res, buf);
  } catch (e) {
    console.error('tts', e.message);
    return json(res, 502, { error: 'The studio voice failed.', why: e.name === 'AbortError' ? 'timeout' : e.message });
  }
}
function mp3(res, buf) {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Cache-Control', 'public, max-age=31536000, s-maxage=31536000, immutable');
  res.end(buf);
}
function json(res, code, obj) { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(obj)); }
