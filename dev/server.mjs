// Local test server: serves the app and the API with an in-memory database.
// node dev/server.mjs [port]   ·   POST /dev/skew?h=12 moves the server clock forward 12 hours
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
globalThis.__mnMemory = new Map();
globalThis.__mnSkew = 0;
if (process.env.FAKEAI) {   // a stand-in for the AI writer: records every prompt and answers in Vinnie's shape
  const fs = await import('node:fs');
  globalThis.__mnFakeAI = async (kind, sys, user) => {
    fs.appendFileSync('/tmp/ai.log', `\n===== ${kind}\n${user}\n`);
    if (kind !== 'end' && /Mafia #|\(Mafia!\)|whole truth/.test(user)) fs.appendFileSync('/tmp/ai.log', '!!!! LEAK\n');
    await new Promise(r => setTimeout(r, 300));
    if (/Theme idea/.test(user)) return JSON.stringify({ town: 'The Salty Gull', tagline: 'A leaky pirate ship lost at sea.', night: ['Night falls on {t}. The crew sleeps.', 'Fog rolls over {t}.'], death: ['{n} walked the plank.', '{n} was found in the rum barrel.'], quiet: ['Everyone on {t} woke up.'], save: ['The doc fished {n} out of the sea.'] });
    if (/"say"/.test(sys)) { const alive = ((user.match(/Still alive: ([^.]*)\./) || [])[1] || '').split(', ').filter(Boolean), me = (sys.match(/^You are ([^,]+),/) || [])[1]; const o = alive.filter(n => n !== me), pick = o[Math.floor(Math.random() * o.length)];
      fs.appendFileSync('/tmp/ai.log', `\n===== bot ${me}\n${sys.slice(0, 600)}\n`);
      return JSON.stringify({ say: `I have a bad feeling about ${pick}.`, claim: Math.random() < .3 ? { role: 'townsperson', note: 'just a regular guy' } : null, accuse: Math.random() < .4 ? pick : null, second: Math.random() < .5 ? pick : null, vote: Math.random() < .5 ? pick : null }); }
    return JSON.stringify({ headline: kind === 'end' ? 'The Long Con' : 'Fear Grips Town', lines: [`AI line one for ${kind}.`, `AI line two, quoting the square.`] });
  };
}
const { default: handler } = await import('../api/r.js');
const root = new URL('..', import.meta.url).pathname, port = +process.argv[2] || 8790;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.css': 'text/css' };
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/dev/skew') { globalThis.__mnSkew += (+u.searchParams.get('h') || 0) * 3600e3; res.end(JSON.stringify({ skewH: globalThis.__mnSkew / 3600e3 })); return; }
  if (u.pathname === '/dev/dump') { const e = globalThis.__mnMemory.get('mn:g:' + u.searchParams.get('g')); res.end(e ? e.v : 'none'); return; }
  if (u.pathname === '/api/tts' && process.env.FAKETTS) {   // a stand-in studio voice: a short tone for every line
    globalThis.__ttsN = (globalThis.__ttsN || 0) + (u.searchParams.has('t') ? 1 : 0);
    if (u.searchParams.has('on')) { res.setHeader('content-type', 'application/json'); res.end('{"on":true}'); return; }
    res.setHeader('content-type', 'audio/mpeg'); res.end(await readFile('/tmp/tone.mp3')); return;
  }
  if (u.pathname === '/dev/ttsn') { res.end(String(globalThis.__ttsN || 0)); return; }
  if (u.pathname === '/api/manifest') { req.query = Object.fromEntries(u.searchParams); const { default: mf } = await import('../api/manifest.js'); return mf(req, res); }
  if (u.pathname === '/api/r') {
    let body = ''; for await (const c of req) body += c;
    req.query = Object.fromEntries(u.searchParams); req.body = body ? JSON.parse(body) : {};
    return handler(req, res);
  }
  const p = normalize(join(root, u.pathname === '/' ? 'index.html' : u.pathname));
  if (!p.startsWith(root)) { res.statusCode = 403; return res.end(); }
  try { const d = await readFile(p); res.setHeader('Content-Type', TYPES[extname(p)] || 'application/octet-stream'); res.end(d); }
  catch { res.statusCode = 404; res.end('not found'); }
}).listen(port, () => console.log('dev server on', port));
