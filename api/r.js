// Mafia Night play-apart API: one endpoint, /api/r?a=<action>
import webpush from 'web-push';
import * as E from './_engine.js';
import { r, pipe, K, load, save, withLock, configured } from './_store.js';
import * as AI from './_vinnie.js';
import { waitUntil } from '@vercel/functions';
// work that can finish after the reply goes out (alerts, Vinnie's writing, AI players)
const later = f => { const p = Promise.resolve().then(f).catch(e => console.error('later', e)); try { waitUntil(p); } catch { } return p; };

// Alert keys are made by the server itself on first use and kept only in its own database.
let VAPID = null;
async function vapid() {
  if (VAPID) return VAPID;
  let k = JSON.parse(await r('GET', 'mn:vapid') || 'null');
  if (!k) { await r('SET', 'mn:vapid', JSON.stringify(webpush.generateVAPIDKeys()), 'NX'); k = JSON.parse(await r('GET', 'mn:vapid')); }
  webpush.setVapidDetails('mailto:mafia-night@example.com', k.publicKey, k.privateKey);
  return (VAPID = k);
}
const NOW = () => Date.now() + (globalThis.__mnSkew || 0);   // tests can fast-forward the clock
const MAXCHAT = 400;

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const q = req.query || {}, b = (typeof req.body === 'string' ? safeJSON(req.body) : req.body) || {}, a = q.a || b.a;
  try {
    if (!configured()) return send(res, 503, { error: 'The play-apart server is not set up yet: its database is missing.' });
    const out = await route(a, Object.assign({}, q, b, { __ip: req.headers && (req.headers['x-forwarded-for'] || req.headers['x-real-ip']) || '' }));
    send(res, 200, out);
  } catch (e) {
    send(res, e.user ? 400 : 500, { error: e.user ? e.message : 'Something went wrong on the server. Try again.' });
    if (!e.user) console.error(e);
  }
}
const send = (res, code, obj) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)); };
const safeJSON = s => { try { return JSON.parse(s); } catch { return {}; } };
const gidOf = x => String(x || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 8);

async function route(a, d) {
  const now = NOW();
  switch (a) {
    case 'vapid': return { key: (await vapid()).publicKey };
    case 'create': {
      const { st, me } = E.createGame({ name: d.name, pk: d.pk, pa: d.pa, lk: d.lk, dev: d.dev, tz: d.tz, morning: d.morning, evening: d.evening, settings: d.settings }, now);
      me.seen = now;
      await save(st);
      return { gid: st.id, token: me.token };
    }
    case 'join': return withGame(d, true, async st => { const p = E.addPlayer(st, d); p.seen = now; return { save: true, out: { gid: st.id, token: p.token, name: p.name } }; });
    case 'rejoin': {
      const gid = gidOf(d.gid), key = `mn:rj:${gid}:${new Date().toISOString().slice(0, 13)}`;
      const n = await r('INCR', key); if (n === 1) await r('EXPIRE', key, 3700);
      if (n > 30) throw E.err('Too many tries. Wait an hour, or ask the host.');
      return withGame(d, true, async st => { const i = E.findSeat(st, d.name, d.code); if (i < 0) throw E.err('That name and seat code do not match anyone in this game.'); const p = st.players[i]; return { out: { gid: st.id, token: p.token, name: p.name } }; });
    }
    case 'state': {
      // most checks change nothing: answer those straight from the database, without taking the game's lock
      const st = await load(gidOf(d.gid)); if (!st) throw E.err('That game does not exist, or it has expired.');
      const me = E.findByToken(st, String(d.token || '')); if (me < 0) throw E.err('This phone is not part of that game.');
      const now = NOW(), p = st.players[me];
      const quiet = !(st.status === 'live' && now >= st.phase.ends) && p.seen && now - p.seen <= 10 * 60e3 && !(AI.aiOn() && needsAI(st, now));
      if (quiet) return stateFor(st, me, d);
      return withGame(d, false, async (st, me) => ({ out: await stateFor(st, me, d) }));
    }
    case 'start': return withGame(d, false, async (st, me) => { host(st, me); E.startGame(st, now); st.lore = String(d.lore || '').split('\n').map(x => x.slice(0, 200)).filter(Boolean).slice(0, 14).join('\n'); return { save: true, notify: [['start']], out: await stateFor(st, me, {}) }; });
    case 'advance': return withGame(d, false, async (st, me) => { host(st, me); const f = E.advanceNow(st, now); return { save: true, notify: f.map(x => [x]), out: await stateFor(st, me, {}) }; });
    case 'cancel': return withGame(d, false, async (st, me) => { host(st, me); const f = E.callOff(st, now); return { save: true, notify: f.map(x => [x]), out: await stateFor(st, me, {}) }; });
    case 'act': return withGame(d, false, async (st, me) => {
      const result = E.act(st, me, d.kind, d.t, now, d);
      const notify = [];
      if (result && result.trial !== undefined) notify.push(['trial', result.trial]);
      if (d.kind === 'pardon') notify.push(['pardon', me]);
      return { save: true, notify, out: Object.assign(await stateFor(st, me, d), { result }) };
    });
    case 'whisper': return withGame(d, false, async (st, me) => {
      if (st.status !== 'live') throw E.err('Whispers are only for a game in progress.');
      const p = st.players[me], to = +d.to, q = st.players[to], text = String(d.text || '').replace(/\s+/g, ' ').trim().slice(0, MAXCHAT);
      if (!p.alive) throw E.err('Ghosts cannot whisper.');
      if (!q || to === me || !q.alive) throw E.err('Whisper to someone who is still alive.');
      if (!text) throw E.err('Say something first.');
      await pipe([['RPUSH', K.chat(st.id, 'whisper'), JSON.stringify({ at: now, i: me, to, text })], ['EXPIRE', K.chat(st.id, 'whisper'), 60 * 24 * 3600]]);
      await push(st, [to], { title: `${p.name} whispered to you`, body: `Everyone saw it happen. Only you can read it. Open ${town(st)} to see what they said.`, url: link(st) });
      return { out: await stateFor(st, me, d) };
    });
    case 'kick': return withGame(d, false, async (st, me) => {
      host(st, me); if (st.status !== 'lobby') throw E.err('Players can only be removed before the game starts.');
      const i = +d.i; if (!st.players[i] || st.players[i].id === st.host) throw E.err('Cannot remove that player.');
      st.players.splice(i, 1); st.ver++; return { save: true, out: await stateFor(st, st.players.findIndex(p => p.id === st.host), {}) };
    });
    case 'chat': return withGame(d, false, async (st, me) => {
      const p = st.players[me], room = d.room === 'ghost' ? 'ghost' : 'town', text = String(d.text || '').replace(/\s+/g, ' ').trim().slice(0, MAXCHAT);
      if (!text) throw E.err('Say something first.');
      if (st.status === 'live' && room === 'town' && !p.alive) throw E.err('Ghosts cannot talk in the town square.');
      if (st.status === 'live' && room === 'ghost' && p.alive) throw E.err('Only ghosts can post here.');
      await pipe([['RPUSH', K.chat(st.id, room), JSON.stringify({ at: now, i: me, name: p.name, text })], ['EXPIRE', K.chat(st.id, room), 60 * 24 * 3600]]);
      // say an AI player's name and they'll answer soon
      if (st.status === 'live' && st.phase.kind === 'day' && room === 'town') st.players.forEach((q, i) => {
        if (q.bot && q.alive && i !== me && new RegExp('\\b' + q.name.split(' ')[0].replace(/[^A-Za-z]/g, '') + '\\b', 'i').test(text)) {
          st.botT = st.botT || {}; const b = st.botT[i + 'd' + st.phase.n]; if (b) b.next = Math.min(b.next, now); else st.botT[i + 'd' + st.phase.n] = { n: 0, next: now };
        }
      });
      return { save: true, out: await stateFor(st, me, d) };
    });
    case 'sub': return withGame(d, false, async (st, me) => {
      const s = d.sub; if (!s || !s.endpoint || !/^https:\/\//.test(s.endpoint)) throw E.err('That notification setup did not work.');
      const p = st.players[me]; p.subs = p.subs.filter(x => x.endpoint !== s.endpoint).concat([{ endpoint: s.endpoint, keys: s.keys }]).slice(-4);
      await push(st, [me], { title: 'Alerts are on', body: `Vinnie will let you know when there's news in ${town(st)}.`, url: link(st) });
      return { save: true, out: { ok: true } };
    });
    case 'unsub': return withGame(d, false, async (st, me) => { st.players[me].subs = []; return { save: true, out: { ok: true } }; });
    case 'tick': return tick(now);
    // an AI player at an in-person table says something out loud (the narrator device sends what it knows)
    case 'tablebot': {
      if (!AI.aiOn()) return { say: null };
      const ip = String(d.__ip || '').split(',')[0].trim() || 'x', key = `mn:tbip:${ip}:${new Date().toISOString().slice(0, 13)}`;
      const n = await r('INCR', key); if (n === 1) await r('EXPIRE', key, 3700);
      if (n > 120) return { say: null };
      return { say: await AI.tableTalk(d) };
    }
    case 'addbot': return withGame(d, false, async (st, me) => { host(st, me); E.addBot(st); return { save: true, out: await stateFor(st, me, d) }; });
    // Vinnie writes a whole custom setting from one idea
    case 'theme': {
      if (!AI.aiOn()) throw E.err('Custom themes need Vinnie\'s AI pen, which is not set up.');
      const ip = String(d.__ip || '').split(',')[0].trim() || 'x', key = `mn:themeip:${ip}:${new Date().toISOString().slice(0, 10)}`;
      const n = await r('INCR', key); if (n === 1) await r('EXPIRE', key, 90000);
      if (n > 15) throw E.err('Vinnie has written enough themes for today. Try again tomorrow.');
      const pack = await AI.theme(String(d.idea || ''));
      if (!pack) throw E.err('Vinnie could not write that one. Try a different idea.');
      return { pack };
    }
    case 'ai': return { on: AI.aiOn(), last: AI.lastErr };
    // an in-person game's narrator device asks Vinnie for a fresh line; it sends only what the room already knows
    case 'vinnie': {
      if (!['morning', 'verdict', 'end', 'intro'].includes(d.kind)) throw E.err('Unknown request.');
      if (!AI.aiOn()) return { ai: null };
      const ip = String((d.__ip || '')).split(',')[0].trim() || 'x', key = `mn:aiip:${ip}:${new Date().toISOString().slice(0, 13)}`;
      const n = await r('INCR', key); if (n === 1) await r('EXPIRE', key, 3700);
      if (n > 40) return { ai: null };
      const ai = await AI.write(d.kind, AI.factsFromClient(typeof d.facts === 'string' ? safeJSON(d.facts) : d.facts || {}), { timeout: 6000 }); return ai ? { ai } : { ai: null, why: AI.lastErr };
    }
    // a player asks Vinnie a question in the town square; he answers from the public record only
    case 'ask': return withGame(d, false, async (st, me) => {
      const p = st.players[me], q = String(d.text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (st.status !== 'live') throw E.err('Vinnie only takes questions during a game.');
      if (!p.alive) throw E.err('Ghosts cannot talk in the town square.');
      if (!q) throw E.err('Ask Vinnie something first.');
      if (!AI.aiOn()) throw E.err('Vinnie is not taking questions in this town yet.');
      const k = `${st.phase.kind}${st.phase.n}`; p.asked = p.asked || {};
      if ((p.asked[k] || 0) >= 3) throw E.err('Vinnie has answered three of your questions today. Ask again tomorrow.');
      p.asked[k] = (p.asked[k] || 0) + 1;
      const town = (await r('LRANGE', K.chat(st.id, 'town'), -40, -1)).map(safeJSON);
      const f = AI.factsFromState(st, { type: 'ask', n: st.phase.n }, town);
      f.asker = p.name; f.question = q;
      const ans = await AI.write('ask', f, { timeout: 8000, max: 260 });
      const msgs = [{ at: now, i: me, name: p.name, text: 'Vinnie, ' + q }, { at: now + 1, i: -1, name: 'Vinnie', vin: true, text: ans ? ans.l.join(' ') : 'Vinnie lights a cigar and says nothing. Try again later.' }];
      await pipe([['RPUSH', K.chat(st.id, 'town'), ...msgs.map(m => JSON.stringify(m))], ['EXPIRE', K.chat(st.id, 'town'), 60 * 24 * 3600]]);
      return { save: true, out: await stateFor(st, me, d) };
    });
    default: throw E.err('Unknown request.');
  }
}
const host = (st, me) => { if (st.players[me].id !== st.host) throw E.err('Only the host can do that.'); };

// load, resolve anything due, run the action, save. The lock is held only for that quick part;
// alerts and Vinnie's AI writing happen afterwards, so one slow AI call never blocks everyone else's phone.
async function withGame(d, joining, fn) {
  const gid = gidOf(d.gid); if (!gid) throw E.err('Missing game code.');
  let after = null;
  const out = await withLock(gid, async () => {
    const st = await load(gid); if (!st) throw E.err('That game does not exist, or it has expired.');
    let me = -1;
    if (!joining) { me = E.findByToken(st, String(d.token || '')); if (me < 0) throw E.err('This phone is not part of that game.'); }
    const now = NOW(), ver0 = st.ver, seen = me >= 0 && E.touch(st, me, now), fired = E.resolveDue(st, now);
    const res = await fn(st, me) || {};
    const notify = fired.map(x => [x]).concat(res.notify || []);
    if (res.save || seen || st.ver !== ver0) await save(st);
    after = { st, notify };
    return res.out;
  });
  if (after.notify.length) later(async () => { for (const [kind, x] of after.notify) await announce(after.st, kind, x); });
  if (AI.aiOn() && needsAI(after.st, NOW())) later(() => aiWork(gid));
  return out;
}
async function stateFor(st, me, d) {
  const v = E.view(st, me); v.now = NOW(); v.ai = AI.aiOn();
  const tc = Math.max(0, +d.tc || 0), gc = Math.max(0, +d.gc || 0), ghostOK = st.status === 'over' || (st.players[me] && !st.players[me].alive);
  const wc = Math.max(0, +d.wc || 0);
  const [town, ghost, wh] = await pipe([['LRANGE', K.chat(st.id, 'town'), tc, -1], ['LRANGE', K.chat(st.id, 'ghost'), ghostOK ? gc : 0, ghostOK ? -1 : -2], ['LRANGE', K.chat(st.id, 'whisper'), wc, -1]]);
  // everyone sees that a whisper happened; only the two people in it (and the dead) can read it
  const whisper = (wh || []).map(safeJSON).map(x => ghostOK || x.i === me || x.to === me ? x : { at: x.at, i: x.i, to: x.to });
  v.chat = { town: town.map(safeJSON), townFrom: tc, ghost: ghostOK ? ghost.map(safeJSON) : [], ghostFrom: gc, whisper, whisperFrom: wc };
  return v;
}

/* ---------- alerts ---------- */
const FLAV_TOWN = { feast: 'Gravy Falls', noir: 'Palermo Falls', silly: 'Lower Snickerdoodle' };
const town = st => FLAV_TOWN[st.settings.flavor] || 'Palermo Falls';
const link = st => `/?remote=${st.id}`;
async function announce(st, kind, x) {
  const all = st.players.map((p, i) => i), t = town(st), nm = i => (st.players[i] || {}).name || 'Someone';
  const m = {
    start: { title: 'Mafia Night has begun', body: `Night falls on ${t}. Open the app to see your secret role.` },
    morning: { title: `Morning in ${t}`, body: 'Vinnie has news from last night. The town square is open and voting has begun.' },
    night: { title: `Night falls on ${t}`, body: 'The town has voted. If you have something to do tonight, do it before morning.' },
    end: { title: 'The game is over', body: `Open the app to see who was who in ${t}. Your story card is waiting.` },
    trial: { title: `${nm(x)} is on trial`, body: `The accusation was seconded in ${t}. Votes can only go to people on trial.` },
    pardon: { title: 'The Mayor steps forward', body: `${nm(x)} is the Mayor of ${t}, and has used their one pardon.` }
  }[kind];
  if (m) await push(st, all, Object.assign({ url: link(st) }, m));
}
async function push(st, idxs, msg) {
  if (!st.players.some((p, i) => idxs.includes(i) && p.subs.length)) return;
  await vapid();
  const dead = [];
  await Promise.all(idxs.map(async i => {
    const p = st.players[i]; if (!p || !p.subs.length) return;
    for (const s of p.subs) {
      try { await webpush.sendNotification(s, JSON.stringify(msg), { TTL: 6 * 3600 }); }
      catch (e) { if (e.statusCode === 404 || e.statusCode === 410) dead.push(s.endpoint); }
    }
  }));
  if (dead.length) await withLock(st.id, async () => { const g = await load(st.id); if (!g) return; g.players.forEach(p => { p.subs = p.subs.filter(x => !dead.includes(x.endpoint)); }); await save(g); });
}

/* ---------- the timer: called every few minutes by the scheduler, and safe to call any time ---------- */
// Vinnie writes the newest morning papers, verdicts and the final recap (each event gets one try),
// and AI players speak up a few times each day, sooner when someone says their name.
// the final recap is always worth writing; old papers aren't once the story has moved on
const aiEvents = (st, now) => st.events.filter(e => ['morning', 'verdict', 'end'].includes(e.type) && !e.aiT && e.at > now - (e.type === 'end' ? 7 * 24 : 13) * 3600e3).slice(-3);
function dueBots(st, now, limit, claim) {
  if (st.status !== 'live' || st.phase.kind !== 'day' || now >= st.phase.ends) return [];
  const P = st.players, day = 'd' + st.phase.n, span = st.phase.ends - st.phase.started, out = [];
  st.botT = st.botT || {};
  for (const i of P.map((p, i) => i).filter(i => P[i].bot && P[i].alive).sort(() => Math.random() - .5)) {
    if (out.length >= limit) break;
    const k = i + day, b = st.botT[k] || { n: 0, next: st.phase.started + span * (0.05 + Math.random() * 0.25) };
    if (claim && !st.botT[k]) st.botT[k] = b;
    if (b.n >= 4 || now < b.next) continue;
    if (claim) { b.n++; b.next = now + span * (0.18 + Math.random() * 0.2); }
    out.push(i);
  }
  return out;
}
function needsAI(st, now) {
  if (st.status === 'lobby') return false;
  if (aiEvents(st, now).length) return true;
  if (st.status !== 'live' || st.phase.kind !== 'day') return false;
  const P = st.players, day = 'd' + st.phase.n;
  return P.some((p, i) => p.bot && p.alive && (!st.botT || !st.botT[i + day] || (st.botT[i + day].n < 4 && now >= st.botT[i + day].next)));
}
async function aiRound(gid, limit = 2) {
  if (!AI.aiOn()) return false;
  const busy = 'mn:ai:' + gid;
  if (!await r('SET', busy, '1', 'NX', 'PX', 30000)) return false;   // someone else's request is already on it
  try {
    let plan = null;
    await withLock(gid, async () => {
      const st = await load(gid); if (!st) return;
      const now = NOW(), evs = aiEvents(st, now), bots = dueBots(st, now, limit, true);
      if (!evs.length && !bots.length) { if (st.botT) await save(st); return; }
      evs.forEach(e => { e.aiT = 1; });
      await save(st);
      plan = { st: JSON.parse(JSON.stringify(st)), evs: evs.map(e => e.id), bots, key: st.phase.kind + st.phase.n };
    });
    if (!plan) return false;
    const chat = (await r('LRANGE', K.chat(gid, 'town'), -40, -1)).map(safeJSON);
    const evOut = await Promise.all(plan.evs.map(id => { const e = plan.st.events.find(x => x.id === id); return AI.write(e.type, AI.factsFromState(plan.st, e, chat)); }));
    const said = [];
    for (const i of plan.bots) {
      const j = await AI.botTurn(plan.st, i, chat); if (!j) continue;
      const text = String(j.say || '').replace(/\s+/g, ' ').trim().slice(0, 300);
      if (text) chat.push({ at: NOW(), i, name: plan.st.players[i].name, text });
      said.push([i, j, text]);
    }
    await withLock(gid, async () => {
      const st = await load(gid); if (!st) return;
      plan.evs.forEach((id, k) => { const e = st.events.find(x => x.id === id); if (e && evOut[k]) e.ai = evOut[k]; });
      const now = NOW(), P = st.players, same = st.status === 'live' && st.phase.kind + st.phase.n === plan.key;
      for (const [i, j, text] of said) {
        if (!same || !P[i].alive) continue;
        if (text) await pipe([['RPUSH', K.chat(gid, 'town'), JSON.stringify({ at: now, i, name: P[i].name, text })], ['EXPIRE', K.chat(gid, 'town'), 60 * 24 * 3600]]);
        const name = s => { const x = String(s || '').toLowerCase().trim(); if (x === 'no one' || x === 'nobody') return -1; return P.findIndex(p => p.alive && p.name.toLowerCase() === x); };
        const tryAct = (kind, t, x) => { try { E.act(st, i, kind, t, now, x); } catch (e) { if (!e.user) throw e; } };
        if (j.claim && j.claim.role) tryAct('claim', 0, { role: String(j.claim.role).toLowerCase(), note: j.claim.note });
        if (j.accuse) { const t = name(j.accuse); if (t >= 0) tryAct('accuse', t); }
        if (j.second) { const t = name(j.second); if (t >= 0) tryAct('second', t); }
        if (j.vote) { const t = name(j.vote); if (t >= -1) tryAct('vote', t); }
      }
      st.ver++;
      await save(st);
    });
    return true;
  } finally { await r('DEL', busy); }
}
// keep going while there's more to write (news that arrived while Vinnie was busy), a few rounds at most
async function aiWork(gid) { let did = false; for (let k = 0; k < 3; k++) { if (!await aiRound(gid)) break; did = true; const st = await load(gid); if (!st || !needsAI(st, NOW())) break; } return did; }
async function tick(now) {
  const ids = await r('SMEMBERS', K.live), done = [];
  for (const id of ids) {
    try {
      let st = null, fired = [], remind = [];
      await withLock(id, async () => {
        st = await load(id); if (!st) { await r('SREM', K.live, id); return; }
        fired = E.resolveDue(st, now);
        // a reminder 90 minutes before the deadline, once per phase, to anyone who still has something to do
        let touched = fired.length > 0;
        if (st.status === 'live' && st.phase.ends - now < 90 * 60e3) {
          const key = `${st.phase.kind}${st.phase.n}`;
          if (!st.reminded[key]) { st.reminded[key] = 1; remind = E.pending(st); touched = true; }
        }
        if (touched) await save(st);
      });
      if (!st) continue;
      for (const k of fired) await announce(st, k);
      if (remind.length) await push(st, remind, st.phase.kind === 'day'
        ? { title: 'Voting closes soon', body: `You haven't voted yet in ${town(st)}. The town decides at ${st.evening}.`, url: link(st) }
        : { title: 'Night is almost over', body: `Morning comes at ${st.morning}. If you have something to do tonight, do it now.`, url: link(st) });
      await aiWork(id);
      done.push({ id, fired, reminded: remind.length });
    } catch (e) { console.error('tick', id, e); }
  }
  return { ok: true, games: ids.length, done };
}
