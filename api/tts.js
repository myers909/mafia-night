// Vinnie's studio voice: GET /api/tts?t=<one whole line>&s=<style>  ->  mp3
// Every sentence is made once, then served from Vercel's edge cache and our own database forever after,
// so repeated lines (rules, night calls) cost nothing. New lines are capped per device and per day.
import { createHash } from 'node:crypto';
import { r, configured } from './_store.js';
import SCRIPT from './_script.js';
import { accentify } from './_accent.js';
const FIXED = new Set(SCRIPT.map(x => x[0]));

const KEY = () => process.env.OPENAI_API_KEY || process.env.openai_api_key || '';
const DAILY_CHARS = 60000;   // about an hour of new speech a day, a hard ceiling on cost
const MODEL = 'gpt-4o-mini-tts';
const DIRECTION = `Voice: Vinnie, the narrator of a 1940s radio crime show. Low, gravelly, smoky, with a hint of old New York.
Tone: wry and conspiratorial, a little menacing but always playful, like he knows a secret and is enjoying it.
Pacing: measured and theatrical, with small dramatic pauses before names and reveals. Never rushed.
Delivery: an old-time radio announcer leaning into the microphone.`;
// Vinnie: a fast-talking 1920s Chicago wiseguy. Game calls are rapid-fire; the big stories (rules, finale, news) a touch slower.
const VIN_STORY = `Voice: Vinnie, a 1920s Chicago gangster born in Little Italy. A strong Italian-American accent: Italian vowels, a rough Chicago edge, talking like a real guy, not reading.
Texture: deep and gravelly, smooth and relaxed, never strained.
Pacing: fast. Rapid-fire, like an old gangster picture. Words tumble out quickly and phrases run straight into each other. Only the briefest beat before a name. Never slow, never drawn out.
Tone: tough, sly, having a great time.`;
const VIN_QUICK = VIN_STORY.replace('Pacing: fast.', 'Pacing: very fast, almost a patter, like a fast-talking bookie.');
// styles: [base voice, direction, use accent spelling]
const STYLES = { noir: ['onyx', DIRECTION], vin: ['onyx', VIN_QUICK, 1], vin_story: ['onyx', VIN_STORY, 1] };
// gallery: every built-in voice, stock (no direction) and as Vinnie, for /voices.html
const ALL_VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer', 'verse', 'marin', 'cedar'];
ALL_VOICES.forEach(v => { STYLES['raw_' + v] = [v, '']; STYLES['v_' + v] = [v, VIN_QUICK, 1]; });
// the AI table players: each one has their own voice
const TABLE = [['Sal', 'ash', 'a nervous deli owner who over-explains everything'], ['Nonna Rosa', 'sage', 'a sweet Italian grandmother who notices everything and trusts nobody'], ['Big Paulie', 'echo', 'a loud, confident guy who accuses people early and often'], ['Frankie Two-Times', 'verse', 'a jumpy guy who repeats himself'], ['Aunt Connie', 'coral', 'a gossip who lives for drama'], ['Joey Meatballs', 'ballad', 'a goofy guy always thinking about food'], ['Lucky Lou', 'cedar', 'a calm gambler who talks in odds'], ['Dolores', 'marin', 'a sharp-tongued, very logical retired schoolteacher']];
TABLE.forEach(([n, v, who]) => { STYLES['bot_' + n.toLowerCase().replace(/[^a-z]/g, '')] = [v, `Voice: ${n}, ${who}, playing a party game with friends. Natural, casual and conversational, like talking at a table, with a light Italian-American flavor. Brisk pace.`]; });
const STYLE = 'vin';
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
const idOf = (text, sty) => createHash('sha1').update(STYLES[sty][0] + '|' + STYLES[sty][1] + (STYLES[sty][2] ? '|A3' : '') + '|' + text).digest('hex');
const voiced = (text, sty) => STYLES[sty][2] ? (text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [text]).map(x => accentify(x.trim())).join(' ') : text;
async function make(text, sty) {
  const [voice, instructions] = STYLES[sty]; text = voiced(text, sty); const ac = new AbortController(), t = setTimeout(() => ac.abort(), 20000);
  try {
    const up = await fetch('https://api.openai.com/v1/audio/speech', { method: 'POST', signal: ac.signal, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + KEY() }, body: JSON.stringify(Object.assign({ model: MODEL, voice, input: text, response_format: 'mp3' }, instructions ? { instructions } : {})) });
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
  const batch = SCRIPT.slice(from, from + 40), out = { from, total: SCRIPT.length, made: 0, had: 0, failed: [] };
  await Promise.all(batch.map(async ([text, pace]) => {
    const st = sty === 'noir' ? 'noir' : pace === 'story' ? 'vin_story' : 'vin', id = idOf(text, st);
    if (await r('EXISTS', 'mn:tts:' + id)) { await r('PERSIST', 'mn:tts:' + id); out.had++; return; }
    try { await keep(id, text, await make(text, st)); out.made++; } catch (e) { out.failed.push(e.message.slice(0, 80)); }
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
