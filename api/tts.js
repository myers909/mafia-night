// Vinnie's studio voice: GET /api/tts?t=<one sentence>  ->  mp3
// Every sentence is made once, then served from Vercel's edge cache and our own database forever after,
// so repeated lines (rules, night calls) cost nothing. New lines are capped per device and per day.
import { createHash } from 'node:crypto';
import { r, configured } from './_store.js';
import SCRIPT from './_script.js';
import { accentify } from './_accent.js';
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
const DON = `Voice: Vinnie as an old Sicilian-born mob boss in 1940s New York. A very thick Italian accent, heavy and unmistakable: rolled r's, vowels added to word endings, Italian music in every sentence.
Texture: hoarse, raspy and breathy, as if his throat is full of gravel and cigar smoke. Soft-spoken, never loud. He never needs to raise his voice.
Tone: calm, paternal, quietly menacing. Every word is a favor you will be asked to repay someday.
Pacing: slow and deliberate, with long, heavy pauses before names and important words.`;
const DON2 = `Voice: an elderly Sicilian Mafia don, speaking in a hushed, breathy, raspy near-whisper. His voice is worn out and gravelly, full of vocal fry, as if he has smoked cigars for fifty years and his throat was injured long ago.
Accent: a very thick Sicilian Italian accent, heavy and unmistakable, rolled r's, vowels added to word endings.
Delivery: barely above a whisper, close to the microphone. Slow and mumbled, jaw relaxed as if his cheeks are full. Long, heavy pauses before names and important words. Never loud, never theatrical, never cheerful.
Tone: calm, paternal, quietly dangerous. He is doing you a favor by speaking at all.`;
// audition takes of the whispered Don on several base voices, for /voice.html
const TEST_VOICES = ['onyx', 'ash', 'ballad', 'verse', 'echo', 'cedar'];
// voice styles: players pick one in the app's settings; each style's lines are made and kept separately
const STYLES = { noir: ['onyx', DIRECTION], wiseguy: ['onyx', WISEGUY], wiseguy2: ['ash', DON] };
TEST_VOICES.forEach(v => { STYLES['t_' + v] = [v, DON2]; });
// round two: four Italian-American characters, each reading "accent spelling" with Italian sprinkled in
const BROOKLYN = `Voice: Vinnie, a 1950s Brooklyn wiseguy. Thick Italian-American New York accent, fast and street-smart, a little nasal, talks with his hands.
Tone: wisecracking, charming, a little dangerous. Read the words exactly as spelled; the spelling is the accent.`;
const SICILIAN = `Voice: Vinnie, an old Sicilian don. Italian is his first language and his English is heavy with it. Hoarse, raspy, breathy, barely above a whisper, slow, with long pauses.
Tone: calm, paternal, quietly dangerous. Read the words exactly as spelled; the spelling is the accent.`;
const NONNO = `Voice: Vinnie, a Neapolitan grandfather who runs the family restaurant. A very thick Italian accent, warm and sing-song, rising and falling like an opera, gravelly from years of shouting across the kitchen.
Tone: dramatic, affectionate, theatrical, but you would never cross him. Read the words exactly as spelled; the spelling is the accent.`;
const CHICAGO = `Voice: Vinnie, a 1920s Chicago gangster from Little Italy. Old-time, gravelly and clipped, Italian-American accent, like a crackly speakeasy radio.
Tone: tough, sly, menacing. Read the words exactly as spelled; the spelling is the accent.`;
Object.assign(STYLES, { a_brooklyn: ['ash', BROOKLYN, 1], a_sicilian: ['onyx', SICILIAN, 1], a_nonno: ['ballad', NONNO, 1], a_chicago: ['verse', CHICAGO, 1] });
const STYLE = 'noir';
const pickStyle = s => STYLES[s] ? s : STYLE;

export default async function handler(req, res) {
  const q = req.query || {}, text = String(q.t || '').replace(/\s+/g, ' ').trim().slice(0, 500), sty = pickStyle(q.s);
  if (q.on !== undefined) return json(res, 200, { on: !!KEY(), styles: Object.keys(STYLES) });
  if (q.show !== undefined) return json(res, 200, { said: voiced(text, sty) });
  if (!KEY()) return json(res, 503, { error: 'The studio voice is not set up.' });
  if (q.warm !== undefined) return warm(res, +q.warm || 0, sty);
  if (!text) return json(res, 400, { error: 'Nothing to say.' });
  const id = idOf(text, sty);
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
    const buf = await make(text, sty);
    await keep(id, text, buf);
    return mp3(res, buf);
  } catch (e) {
    console.error('tts', e.message);
    return json(res, 502, { error: 'The studio voice failed.', why: e.name === 'AbortError' ? 'timeout' : e.message });
  }
}
const idOf = (text, sty) => createHash('sha1').update(STYLES[sty][0] + '|' + STYLES[sty][1] + (STYLES[sty][2] ? '|A1' : '') + '|' + text).digest('hex');
const voiced = (text, sty) => STYLES[sty][2] ? (text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [text]).map(x => accentify(x.trim())).join(' ') : text;
async function make(text, sty) {
  const [voice, instructions] = STYLES[sty]; text = voiced(text, sty); const ac = new AbortController(), t = setTimeout(() => ac.abort(), 20000);
  try {
    const up = await fetch('https://api.openai.com/v1/audio/speech', { method: 'POST', signal: ac.signal, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + KEY() }, body: JSON.stringify({ model: MODEL, voice, input: text, instructions, response_format: 'mp3' }) });
    if (!up.ok) throw new Error(`${up.status} ${(await up.text()).slice(0, 160)}`);
    return Buffer.from(await up.arrayBuffer());
  } finally { clearTimeout(t); }
}
async function keep(id, text, buf) {
  if (!configured() || buf.length >= 700000) return;
  if (FIXED.has(text)) await r('SET', 'mn:tts:' + id, buf.toString('base64'));          // standard lines never expire
  else await r('SET', 'mn:tts:' + id, buf.toString('base64'), 'EX', 180 * 86400);
}
// record the standard script ahead of time, a batch per call: /api/tts?warm=<start>&s=<style>
async function warm(res, from, sty) {
  if (!configured()) return json(res, 503, { error: 'Not set up.' });
  const batch = SCRIPT.slice(from, from + 40), out = { style: sty, from, total: SCRIPT.length, made: 0, had: 0, failed: [] };
  await Promise.all(batch.map(async text => {
    const id = idOf(text, sty);
    if (await r('EXISTS', 'mn:tts:' + id)) { await r('PERSIST', 'mn:tts:' + id); out.had++; return; }
    try { await keep(id, text, await make(text, sty)); out.made++; } catch (e) { out.failed.push(e.message.slice(0, 80)); }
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
