// Mafia Night, play-apart edition: the game rules, run on the server.
// Pure functions over one plain JSON state object per game. No I/O here.
import { randomInt, randomBytes } from 'node:crypto';

export const MINP = 6, MINP_PRACTICE = 3;
const H = 3600e3;
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const autoMafia = n => n < 10 ? 2 : 2 + Math.floor((n - 6) / 4);
const capMafia = (n, k) => Math.max(2, Math.min(k, Math.ceil(n / 2) - 1));
export const newId = (n = 6) => { const L = 'BCDFGHJKLMNPQRSTVWXZ'; let s = ''; for (let i = 0; i < n; i++) s += L[randomInt(L.length)]; return s; };
const token = () => randomBytes(18).toString('base64url');
const clean = (s, n) => String(s || '').replace(/[<>{}]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
const CLUE_POOL = ['doctor', 'sheriff', 'bartender', 'gossip', 'mayor'];
export const CLAIMABLE = ['doctor', 'sheriff', 'bartender', 'gossip', 'mayor', 'jester', 'townsperson'];
const HHMM = s => /^([01]?\d|2[0-3]):[0-5]\d$/.test(String(s)) ? String(s).padStart(5, '0') : null;

/* ---------- time: the schedule runs in the host's time zone ---------- */
function parts(ms, tz) {
  const o = {}; for (const p of new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms))) o[p.type] = +p.value;
  return o;
}
const offset = (ms, tz) => { const p = parts(ms, tz); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000; };
function zoned(y, mo, d, h, mi, tz) { const g = Date.UTC(y, mo - 1, d, h, mi); let t = g - offset(g, tz); t = g - offset(t, tz); return t; }
// the next time the clock reads hh:mm in tz, at least minGap after `after`
export function nextAt(tz, hhmm, after, minGap = 3 * H) {
  const [h, m] = hhmm.split(':').map(Number);
  for (let d = 0; d < 4; d++) { const p = parts(after + d * 24 * H, tz); const t = zoned(p.year, p.month, p.day, h, m, tz); if (t - after >= minGap) return t; }
  return after + 24 * H;
}
export const validTz = tz => { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; } };

/* ---------- create, join, start ---------- */
export function createGame({ name, pk, pa, lk, tz, morning, evening, settings, dev }, now) {
  const s = settings || {};
  const st = {
    v: 1, id: newId(), created: now, status: 'lobby', ver: 1,
    tz: tz && validTz(tz) ? tz : 'America/New_York', morning: HHMM(morning) || '08:00', evening: HHMM(evening) || '20:00',
    settings: { doctor: s.doctor !== false, sheriff: s.sheriff !== false, jester: !!s.jester, mafiaKnow: !!s.mafiaKnow, poll: s.poll !== false, practice: !!s.practice, flavor: ['feast', 'noir', 'silly'].includes(s.flavor) ? s.flavor : s.flavor === 'custom' && cleanPack(s.pack) ? 'custom' : 'noir', pack: s.flavor === 'custom' ? cleanPack(s.pack) : null, mafia: Math.max(0, Math.min(6, +s.mafia || 0)), edition: s.edition === 'classic' ? 'classic' : 'clues', trials: s.trials !== false },
    players: [], host: null, phase: null, acts: null, lastSave: null, log: [], events: [], winner: null, reminded: {}
  };
  const p = addPlayer(st, { name, pk, pa, lk, dev }); st.host = p.id;
  return { st, me: p };
}
export function addPlayer(st, { name, pk, pa, lk, dev }) {
  const dv = clean(dev, 40);
  // the same phone tapping Join twice (or coming back) gets the seat it already has
  if (dv) { const same = st.players.find(p => p.dev === dv && !p.bot); if (same) return same; }
  if (st.status !== 'lobby') throw err('The game has already started. If you joined earlier on another phone, use your seat code.');
  if (st.players.length >= 24) throw err('The game is full.');
  const nm = clean(name, 24) || 'Player';
  if (st.players.some(p => p.name.toLowerCase() === nm.toLowerCase())) throw err(`Someone already joined as ${nm}. If that's you on another phone, use your seat code below. Otherwise add your last initial.`);
  const p = { id: newId(8), token: token(), name: nm, pk: clean(pk, 12), pa: clean(pa, 40).replace(/[.!?]+$/, ''), lk: /^\d-\d-\d$/.test(lk || '') ? lk : '', role: null, num: 0, alive: true, subs: [], code: String(1000 + randomInt(9000)) };
  if (dv) p.dev = dv;
  st.players.push(p); st.ver++;
  return p;
}
// get back into your seat from another phone: your name plus the 4-digit seat code you were shown
export function findSeat(st, name, code) {
  const n = String(name || '').trim().toLowerCase(), c = String(code || '').replace(/\D/g, '');
  if (!n || c.length !== 4) return -1;
  return st.players.findIndex(p => !p.bot && p.code && p.name.toLowerCase() === n && p.code === c);
}
export function startGame(st, now) {
  if (st.status !== 'lobby') throw err('Already started.');
  const S = st.settings, n = st.players.length, need = S.practice ? MINP_PRACTICE : MINP;
  if (n < need) throw err(`You need at least ${need} players to start.`);
  const k = S.practice ? 1 : capMafia(n, S.mafia || autoMafia(n));
  const { sp, pool, bluffs } = dealSpecials(n, k, S);
  st.pool = pool; st.bluffs = bluffs; st.told = []; st.mayorUsed = false;
  const roles = [...Array(k).fill('mafia'), ...sp]; while (roles.length < n) roles.push('townsperson');
  const r = shuffle(roles);
  st.players.forEach((p, i) => { p.role = r[i]; p.alive = true; });
  shuffle(st.players.filter(p => p.role === 'mafia')).forEach((p, i) => p.num = i + 1);
  st.status = 'live';
  st.events.push(ev(st, 'start', now, { k, roles: pool, clues: S.edition === 'clues' }));
  beginNight(st, now, 1);
  st.events[st.events.length - 1].next = st.phase.ends;
  return st;
}
// Classic: the roles ticked in setup. Clues: a random handful of the clue roles, always leaving at least one out,
// so the Mafia get believable lies (roles nobody in town has) and nobody can be sure which roles are real.
export function dealSpecials(n, k, S) {
  if (S.edition === 'clues') {
    const pool = CLUE_POOL.concat(S.jester ? ['jester'] : []), m = Math.max(0, Math.min(pool.length - 1, n - k - 1));
    const sh = shuffle(pool), sp = sh.slice(0, m);
    let bluffs = shuffle(sh.slice(m).filter(r => r !== 'jester')).slice(0, 2); if (!bluffs.length) bluffs = ['townsperson'];
    return { sp, pool, bluffs };
  }
  const sp = []; if (S.doctor) sp.push('doctor'); if (S.sheriff) sp.push('sheriff'); if (S.jester) sp.push('jester');
  while (sp.length > n - k - 1) sp.pop();
  return { sp, pool: sp.slice(), bluffs: null };
}
// a custom theme written by Vinnie's AI pen: short text lines only
function cleanPack(p) {
  if (!p || typeof p !== 'object') return null;
  const line = x => String(x || '').replace(/[<>]/g, '').replace(/\{(?![nt]\})|(?<!\{[nt])\}/g, '').replace(/\s+/g, ' ').trim().slice(0, 220);
  const arr = (a, n) => (Array.isArray(a) ? a : []).map(line).filter(Boolean).slice(0, n);
  const out = { town: clean(p.town, 40), tagline: clean(p.tagline, 160), night: arr(p.night, 4), death: arr(p.death, 5).filter(x => x.includes('{n}')), quiet: arr(p.quiet, 3), save: arr(p.save, 3) };
  return out.town && out.night.length && out.death.length && out.quiet.length ? out : null;
}
const ev = (st, type, at, data) => ({ id: st.events.length + 1, type, at, seed: randomInt(1e9), ...data });
function beginNight(st, at, n) {
  st.phase = { kind: 'night', n, started: at, ends: nextAt(st.tz, st.morning, at) };
  st.acts = { picks: {}, save: null, check: null, sus: {}, votes: {}, info: nightInfo(st, n), acc: [], pardon: null };
  st.log.push({ night: n, picks: [], save: null, check: null, sus: [], out: null, info: st.acts.info });
  st.ver++;
}
// the clue roles learn something true each night: the Bartender one innocent name, the Gossip (odd nights) a pair with one Mafia in it
function nightInfo(st, n) {
  const P = st.players, idx = P.map((p, i) => i), live = idx.filter(i => P[i].alive), info = {};
  const bar = live.find(i => P[i].role === 'bartender');
  if (bar !== undefined) {
    const c = live.filter(i => i !== bar && P[i].role !== 'mafia'), fresh = c.filter(i => !(st.told || []).includes(i)), from = fresh.length ? fresh : c;
    if (from.length) { const t = from[randomInt(from.length)]; (st.told = st.told || []).push(t); info.bar = { t }; }
  }
  const gos = live.find(i => P[i].role === 'gossip');
  if (gos !== undefined && n % 2 === 1) {
    const m = live.filter(i => P[i].role === 'mafia'), o = live.filter(i => i !== gos && P[i].role !== 'mafia');
    if (m.length && o.length) { const pair = shuffle([m[randomInt(m.length)], o[randomInt(o.length)]]); info.gos = { a: pair[0], b: pair[1] }; }
  }
  return info;
}
function beginDay(st, at) {
  st.phase = { kind: 'day', n: st.phase.n, started: at, ends: nextAt(st.tz, st.evening, at) };
  st.acts.votes = {}; st.acts.acc = []; st.acts.pardon = null;
  st.ver++;
}

/* ---------- actions ---------- */
export function act(st, me, kind, t, now, x = {}) {
  if (st.status !== 'live') throw err('The game is not running.');
  const P = st.players, p = P[me], A = st.acts, ph = st.phase, alive = i => P[i] && P[i].alive;
  if (!p) throw err('Unknown player.');
  if (kind === 'claim') {
    if (!p.alive) throw err('Ghosts cannot make claims.');
    const role = String(x.role || '');
    if (!role) delete p.claim;
    else { if (!CLAIMABLE.includes(role)) throw err('Pick a role to claim.'); p.claim = { role, note: clean(x.note, 80), at: now }; }
    st.ver++; return true;
  }
  t = t === -1 ? -1 : Number(t);
  if (!A.acc) A.acc = [];
  const trial = i => !st.settings.trials || A.acc.some(a => a.t === i && a.sec != null);
  if (kind === 'sus') {
    if (ph.kind !== 'night' || !st.settings.poll || !p.alive) throw err('Not now.');
    if (!alive(t) || t === me) throw err('Pick someone else who is still alive.');
    A.sus[me] = t;
  } else if (kind === 'kill') {
    if (ph.kind !== 'night' || p.role !== 'mafia' || !p.alive) throw err('Not now.');
    if (!alive(t) || t === me || (st.settings.mafiaKnow && P[t].role === 'mafia')) throw err('Pick a living target.');
    A.picks[me] = t;
  } else if (kind === 'save') {
    if (ph.kind !== 'night' || p.role !== 'doctor' || !p.alive) throw err('Not now.');
    if (!alive(t)) throw err('Pick someone who is still alive.');
    if (t === st.lastSave) throw err('You cannot protect the same person two nights in a row.');
    A.save = t;
  } else if (kind === 'check') {
    if (ph.kind !== 'night' || p.role !== 'sheriff' || !p.alive) throw err('Not now.');
    if (A.check) throw err('You already investigated someone tonight.');
    if (!alive(t) || t === me) throw err('Pick someone else who is still alive.');
    A.check = { t, bad: P[t].role === 'mafia' };
  } else if (kind === 'vote') {
    if (ph.kind !== 'day') throw err('Not now.');
    if (!p.alive) {
      // the dead get one ghost vote for the whole game; it is spent only if it counts at the end of a day
      if (p.ghostUsed) throw err('You already used your ghost vote.');
      if (t === -1) { delete A.votes[me]; st.ver++; return true; }
    }
    if (t !== -1 && (!alive(t) || t === me)) throw err('Vote for someone else who is still alive, or no one.');
    if (t !== -1 && !trial(t)) throw err('You can only vote for someone who is on trial.');
    A.votes[me] = t;
  } else if (kind === 'accuse') {
    if (ph.kind !== 'day' || !p.alive) throw err('Not now.');
    if (!alive(t) || t === me) throw err('Accuse someone else who is still alive.');
    if (A.acc.some(a => a.by === me)) throw err('You already made your accusation today.');
    const prior = A.acc.find(a => a.t === t);
    if (prior) {   // already accused: accusing them too counts as the second
      if (prior.sec != null || prior.by === me) return true;
      prior.sec = me; prior.sat = now; st.ver++; return { trial: t };
    }
    A.acc.push({ t, by: me, at: now, sec: null });
  } else if (kind === 'second') {
    if (ph.kind !== 'day' || !p.alive) throw err('Not now.');
    const a = A.acc.find(a => a.t === t);
    if (!a) throw err('Nobody has accused them yet.');
    if (a.sec != null) return true;   // someone beat you to it: they're on trial either way
    if (a.by === me) throw err('Someone else has to second your accusation.');
    if (t === me) throw err('You cannot second your own trial.');
    a.sec = me; a.sat = now; st.ver++;
    return { trial: t };
  } else if (kind === 'pardon') {
    if (ph.kind !== 'day' || !p.alive || p.role !== 'mayor') throw err('Not now.');
    if (st.mayorUsed) throw err('The Mayor can pardon only once a game.');
    if (!alive(t) || t === me) throw err('Pardon someone else who is still alive.');
    st.mayorUsed = true; p.revealed = 'mayor'; A.pardon = { m: me, t, at: now };
  } else throw err('Unknown action.');
  st.ver++;
  return kind === 'check' ? A.check : true;
}

/* ---------- the clock: resolve every phase whose time is up ---------- */
export function resolveDue(st, now) {
  const fired = [];
  let guard = 0;
  if (st.status === 'live') botsAct(st, now, false);
  while (st.status === 'live' && now >= st.phase.ends && guard++ < 20) botsAct(st, st.phase.ends, true), fired.push(st.phase.kind === 'night' ? endNight(st, st.phase.ends) : endDay(st, st.phase.ends));
  return fired;
}
export function advanceNow(st, now) { if (st.status !== 'live') throw err('The game is not running.'); st.phase.ends = Math.min(st.phase.ends, now); return resolveDue(st, now); }

function endNight(st, at) {
  const P = st.players, A = st.acts, L = st.log[st.log.length - 1], n = st.phase.n;
  const mafia = P.map((p, i) => i).filter(i => P[i].role === 'mafia' && P[i].alive);
  const picks = mafia.filter(i => A.picks[i] !== undefined).map(i => ({ num: P[i].num, name: P[i].name, t: A.picks[i] }));
  L.picks = picks;
  L.save = A.save; L.check = A.check;
  L.sus = Object.entries(A.sus).filter(([i]) => P[i].alive).map(([i, t]) => ({ who: P[i].name, t }));
  const kill = picks.length && picks.every(x => x.t === picks[0].t) ? picks[0].t : null;
  // a Doctor who never chose still protects someone, at random, so an absent player cannot give anything away
  const doc = P.findIndex(p => p.role === 'doctor' && p.alive);
  if (doc >= 0 && A.save == null) { const c = P.map((p, i) => i).filter(i => P[i].alive && i !== st.lastSave); if (c.length) { A.save = c[randomInt(c.length)]; L.save = A.save; L.auto = true; } }
  let victim = null;
  if (A.save != null) st.lastSave = A.save; else st.lastSave = null;
  if (kill != null && kill !== A.save) { victim = kill; P[kill].alive = false; L.out = 'kill'; }
  else L.out = kill != null ? 'save' : picks.length > 1 ? 'split' : 'none';
  const drop = dropouts(st, at);
  st.events.push(ev(st, 'morning', at, Object.assign({ n, victim }, victim != null ? { pk: P[victim].pk, pa: P[victim].pa } : {}, drop)));
  const w = winner(st);
  if (w) return finish(st, at, w);
  beginDay(st, at);
  st.events[st.events.length - 1].next = st.phase.ends;
  return 'morning';
}
function endDay(st, at) {
  const P = st.players, A = st.acts, L = st.log[st.log.length - 1], n = st.phase.n;
  const votes = Object.entries(A.votes).filter(([i, t]) => P[i].alive || (!P[i].ghostUsed && +t >= 0)).map(([i, t]) => ({ who: P[i].name, wi: +i, t: +t, g: !P[i].alive || undefined }));
  votes.forEach(x => { if (x.g) P[x.wi].ghostUsed = true; });
  const count = new Map(); votes.forEach(x => count.set(x.t, (count.get(x.t) || 0) + 1));
  const rows = [...count].sort((a, b) => b[1] - a[1]), max = rows.length ? rows[0][1] : 0, lead = rows.filter(r => r[1] === max).map(r => r[0]);
  const v = lead.length === 1 ? lead[0] : -1;
  L.votes = votes.map(({ who, t, g }) => ({ who, t, g })); L.vote = v; L.acc = A.acc.map(a => ({ t: a.t, by: a.by, sec: a.sec }));
  const tally = rows.map(([t, c]) => ({ t, c }));
  let jester = false, pardon = null;
  if (v >= 0 && A.pardon && A.pardon.t === v) { pardon = { m: A.pardon.m, t: v }; L.pardon = pardon; }
  else if (v >= 0) { P[v].alive = false; if (P[v].role === 'jester') jester = true; }
  const drop = dropouts(st, at);
  st.events.push(ev(st, 'verdict', at, Object.assign({ n, v, tally, tie: lead.length > 1, pardon, trials: A.acc.filter(a => a.sec != null).length }, v >= 0 ? { pk: P[v].pk, pa: P[v].pa } : {}, drop)));
  if (jester) return finish(st, at, 'jester');
  const w = winner(st);
  if (w) return finish(st, at, w);
  beginNight(st, at, n + 1);
  st.events[st.events.length - 1].next = st.phase.ends;
  return 'night';
}
// players who haven't opened the game for two full phases in a row "leave town on business"; a missing host hands over the keys
function dropouts(st, at) {
  const out = {}; if (at - st.phase.started < 2 * H) return out;   // phases the host cut short don't count
  const P = st.players, left = [];
  P.forEach((p, i) => {
    p.idle = (p.seen || 0) < st.phase.started ? (p.idle || 0) + 1 : 0;
    if (p.alive && p.idle >= 2) { p.alive = false; p.left = true; left.push(i); }
  });
  if (left.length) out.left = left;
  const h = P.findIndex(p => p.id === st.host);
  if (h >= 0 && P[h].idle >= 2) {
    const c = P.map((p, i) => i).filter(i => i !== h && !P[i].bot && P[i].idle === 0).sort((a, b) => (P[b].alive - P[a].alive) || ((P[b].seen || 0) - (P[a].seen || 0)));
    if (c.length) { st.host = P[c[0]].id; out.host = c[0]; }
  }
  return out;
}
// ---------- AI players: a cast of characters who fill empty seats ----------
export const BOT_CAST = [
  ['Sal', 'a nervous deli owner who over-explains everything'], ['Nonna Rosa', 'a sweet grandmother who notices everything and trusts nobody'],
  ['Big Paulie', 'a loud, confident guy who accuses people early and often'], ['Frankie Two-Times', 'a jumpy guy who repeats himself, repeats himself'],
  ['Aunt Connie', 'a gossip who lives for drama and loves stirring the pot'], ['Joey Meatballs', 'a goofy guy who is always thinking about food'],
  ['Lucky Lou', 'a calm gambler who talks in odds and percentages'], ['Dolores', 'a sharp-tongued, very logical retired schoolteacher'],
];
export function addBot(st) {
  if (st.status !== 'lobby') throw err('AI players can only join before the game starts.');
  const taken = new Set(st.players.map(p => p.name.toLowerCase())), free = BOT_CAST.filter(([n]) => !taken.has(n.toLowerCase()));
  if (!free.length) throw err('The whole AI cast is already here.');
  const [name, persona] = free[randomInt(free.length)];
  const p = addPlayer(st, { name, lk: `${randomInt(8)}-${randomInt(7)}-${randomInt(8)}` });
  p.bot = persona; p.seen = 9e15;      // AI players never "leave town on business"
  return p;
}
// what an AI player does without needing to think out loud: night picks, the secret poll, and its vote when time is nearly up.
// Mafia AI waits for a human partner's pick and follows it, so the family stays united.
export function botsAct(st, now, force) {
  if (st.status !== 'live') return;
  const P = st.players, A = st.acts, ph = st.phase, live = P.map((p, i) => i).filter(i => P[i].alive);
  const late = force || ph.ends - now < 2 * H, rnd = a => a[randomInt(a.length)];
  const claimed = live.filter(i => P[i].claim && ['doctor', 'sheriff', 'bartender', 'gossip'].includes(P[i].claim.role) || P[i].revealed);
  P.forEach((p, i) => {
    if (!p.bot || !p.alive) return;
    const others = live.filter(j => j !== i);
    try {
      if (ph.kind === 'night') {
        if (p.role === 'mafia' && A.picks[i] === undefined) {
          const partner = Object.entries(A.picks).find(([j]) => +j !== i && P[j].alive);
          const prey = others.filter(j => P[j].role !== 'mafia'), juicy = prey.filter(j => claimed.includes(j));
          if (partner) act(st, i, 'kill', +partner[1], now);
          else if (late && prey.length) act(st, i, 'kill', rnd(juicy.length ? juicy : prey), now);
        }
        if (p.role === 'doctor' && A.save == null) { const c = live.filter(j => j !== st.lastSave), pref = c.filter(j => claimed.includes(j) || j === i); if (c.length) act(st, i, 'save', rnd(pref.length && Math.random() < .6 ? pref : c), now); }
        if (p.role === 'sheriff' && A.check == null) { const seen = new Set(st.log.filter(l => l.check).map(l => l.check.t)), c = others.filter(j => !seen.has(j)); if (c.length || others.length) act(st, i, 'check', rnd(c.length ? c : others), now); }
        if (st.settings.poll && A.sus[i] === undefined && others.length) act(st, i, 'sus', rnd(others), now);
      } else if (ph.kind === 'day' && late && A.votes[i] === undefined) {
        const onTrial = (A.acc || []).filter(a => a.sec != null && P[a.t].alive).map(a => a.t);
        let c = (st.settings.trials ? onTrial : others).filter(j => j !== i);
        if (p.role === 'mafia') c = c.filter(j => P[j].role !== 'mafia');
        if (!c.length) return;
        const tally = j => Object.values(A.votes).filter(t => t === j).length, top = Math.max(...c.map(tally));
        act(st, i, 'vote', rnd(c.filter(j => tally(j) === top)), now);
      }
    } catch (e) { if (!e.user) throw e; }
  });
}
export function touch(st, me, now) { const p = st.players[me]; if (p && (!p.seen || now - p.seen > 10 * 60e3)) { p.seen = now; return true; } return false; }
function winner(st) {
  const a = st.players.filter(p => p.alive), m = a.filter(p => p.role === 'mafia').length;
  return m === 0 ? 'town' : m >= a.length - m ? 'mafia' : null;
}
export function callOff(st, now) { if (st.status !== 'live') throw err('The game is not running.'); finish(st, now, 'none'); return ['end']; }
function finish(st, at, w) { st.status = 'over'; st.winner = w; st.phase = { kind: 'over', n: st.phase.n, started: at, ends: null }; st.events.push(ev(st, 'end', at, { winner: w })); st.ver++; return 'end'; }

/* ---------- who still has something to do (for reminders) ---------- */
export function pending(st) {
  if (st.status !== 'live') return [];
  const P = st.players, A = st.acts, out = [];
  P.forEach((p, i) => {
    if (!p.alive) return;
    if (st.phase.kind === 'day') { if (A.votes[i] === undefined) out.push(i); return; }
    const todo = (p.role === 'mafia' && A.picks[i] === undefined) || (p.role === 'doctor' && A.save == null) || (p.role === 'sheriff' && !A.check) || (st.settings.poll && A.sus[i] === undefined);
    if (todo) out.push(i);
  });
  return out;
}

/* ---------- what one player is allowed to see ---------- */
export function view(st, me) {
  const P = st.players, p = P[me], over = st.status === 'over', ghost = !!p && st.status === 'live' && !p.alive;
  const seeAll = over || ghost, A = st.acts || {};
  const v = {
    id: st.id, status: st.status, ver: st.ver, tz: st.tz, morning: st.morning, evening: st.evening, winner: st.winner,
    settings: st.settings, phase: st.phase, now: Date.now(), isHost: p && p.id === st.host,
    players: P.map((q, i) => Object.assign({ i, name: q.name, lk: q.lk || '', alive: q.alive, host: q.id === st.host }, q.bot ? { bot: true } : {}, q.claim ? { claim: q.claim } : {}, q.revealed ? { revealed: q.revealed } : {}, q.left ? { left: true } : {}, !q.alive && st.status === 'live' ? { gv: !q.ghostUsed } : {}, seeAll || i === me ? { role: q.role, num: q.num } : {})),
    pool: st.pool || null,
    events: st.events,
    need: st.settings.practice ? MINP_PRACTICE : MINP
  };
  if (p) {
    v.me = { i: me, name: p.name, role: p.role, num: p.num, alive: p.alive, pk: p.pk, alerts: p.subs.length > 0,
      partners: st.settings.mafiaKnow && p.role === 'mafia' ? P.filter(q => q.role === 'mafia' && q !== p).map(q => `${q.name} (#${q.num})`) : null,
      bluffs: p.role === 'mafia' ? st.bluffs || null : null, bot: p.bot || undefined, mayorUsed: p.role === 'mayor' ? !!st.mayorUsed : undefined, ghostVote: !p.alive && !p.ghostUsed, code: p.code };
    if (st.status === 'live') {
      v.mine = { kill: A.picks[me], save: p.role === 'doctor' ? A.save : undefined, check: p.role === 'sheriff' ? A.check : undefined, sus: A.sus[me], vote: A.votes[me], lastSave: p.role === 'doctor' ? st.lastSave : undefined,
        info: p.role === 'bartender' ? (A.info || {}).bar : p.role === 'gossip' ? (A.info || {}).gos : undefined };
      if (p.role === 'sheriff') v.sheriffLog = st.log.filter(l => l.check).map(l => ({ n: l.night, t: l.check.t, bad: l.check.bad }));
      if (p.role === 'bartender') v.infoLog = st.log.filter(l => l.info && l.info.bar).map(l => ({ n: l.night, t: l.info.bar.t }));
      if (p.role === 'gossip') v.infoLog = st.log.filter(l => l.info && l.info.gos).map(l => ({ n: l.night, a: l.info.gos.a, b: l.info.gos.b }));
    }
  }
  if (st.status === 'live' && st.phase.kind === 'day') {
    v.votes = Object.entries(A.votes).filter(([i]) => P[i].alive || !P[i].ghostUsed).map(([i, t]) => ({ w: +i, t: +t, g: !P[i].alive || undefined }));
    v.acc = A.acc || []; v.pardon = A.pardon || null;
  }
  if (st.status === 'live') v.waiting = pending(st).length;
  if (ghost) v.behind = { picks: Object.entries(A.picks).map(([i, t]) => ({ num: P[i].num, name: P[i].name, t })), save: A.save, check: A.check, info: A.info || {}, bluffs: st.bluffs || null, log: st.log.slice(0, -1) };
  if (over) v.log = st.log;
  return v;
}
export const findByToken = (st, tok) => st.players.findIndex(p => p.token === tok);
export function err(m) { const e = new Error(m); e.user = true; return e; }
