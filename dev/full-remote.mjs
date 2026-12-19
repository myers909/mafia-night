// Full play-apart walkthrough against the dev server: every action, every role, timers, drop-offs, game over.
const B = process.env.B || 'http://localhost:8790';
let fails = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const api = async (a, b) => { const r = await fetch(B + '/api/r?a=' + a, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); const j = await r.json(); if (!r.ok) { const e = new Error(j.error); e.code = r.status; throw e; } return j; };
const bad = async (p, re, m) => { try { await p; ok(false, m + ' (was allowed)'); } catch (e) { ok(re.test(e.message) && e.code === 400, m + ' -> ' + e.message); } };
const skew = h => fetch(B + '/dev/skew?h=' + h);
const toEnd = async t => { const v = await api('state', { gid, token: t }); await skew((v.phase.ends - v.now) / 3600e3 + 0.05); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const host = await api('create', { name: 'Justin', dev: 'devJ', tz: 'America/New_York', morning: '08:00', evening: '20:00', settings: { edition: 'clues', trials: true, poll: true, mafiaKnow: true } });
const gid = host.gid, T = { Justin: host.token };
ok(/^[A-Z]{6}$/.test(gid), 'game created ' + gid);
for (const n of ['Beth Ann', 'Rick', 'Amy', 'Leo', 'Mia', 'Sam']) T[n] = (await api('join', { gid, name: n, dev: 'dev' + n, pk: 'snack', pa: 'cold pizza' })).token;
const again = await api('join', { gid, name: 'Rick', dev: 'devRick' }); ok(again.token === T.Rick, 'same phone joining twice keeps one seat');
await bad(api('join', { gid, name: 'rick', dev: 'other' }), /already joined/, 'name clash refused');
await api('addbot', { gid, token: T.Justin }); await api('addbot', { gid, token: T.Justin });
await bad(api('addbot', { gid, token: T.Rick }), /host/, 'only host adds AI');
await bad(api('start', { gid, token: T.Rick }), /host/, 'only host starts');
let s = await api('state', { gid, token: T.Justin });
ok(s.players.length === 9, '7 people + 2 AI in lobby');
const extra = await api('join', { gid, name: 'Kicked', dev: 'devK' }); s = await api('state', { gid, token: T.Justin });
s = await api('kick', { gid, token: T.Justin, i: s.players.find(p => p.name === 'Kicked').i }); ok(!s.players.some(p => p.name === 'Kicked'), 'host can remove someone in the lobby');
await bad(api('state', { gid, token: extra.token }), /not part/, 'removed player is out');
const amy = await api('state', { gid, token: T.Amy }); ok(/^\d{4}$/.test(amy.me.code), 'seat code shown: ' + amy.me.code);
ok(!JSON.stringify(amy.players).includes(amy.me.code) && !JSON.stringify(amy.players).includes('dev'), 'seat codes and device ids are private');
ok((await api('rejoin', { gid, name: 'amy ', code: amy.me.code })).token === T.Amy, 'rejoin with name + seat code');
await bad(api('rejoin', { gid, name: 'Amy', code: '1111' }), /do not match/, 'wrong seat code refused');
await api('chat', { gid, token: T.Rick, room: 'town', text: 'Lobby smack talk' });

await Promise.allSettled([api('start', { gid, token: T.Justin }), api('start', { gid, token: T.Justin })]);
const V = {}; for (const [n, t] of Object.entries(T)) V[n] = await api('state', { gid, token: t });
ok(Object.values(V).every(v => v.status === 'live' && v.phase.kind === 'night'), 'everyone sees night 1');
await bad(api('join', { gid, name: 'Late', dev: 'devLate' }), /already started/, 'late joiner gets a clear message');
const role = r => Object.keys(V).filter(n => V[n].me.role === r);
console.log('     roles:', Object.fromEntries(Object.entries(V).map(([n, v]) => [n, v.me.role + (v.me.num ? v.me.num : '')])), 'AI:', V.Justin.players.filter(p => p.bot).map(p => p.name).join(', '));
const idx = n => V.Justin.players.find(p => p.name === n).i, names = V.Justin.players.map(p => p.name);
// nobody sees anyone else's role
ok(Object.entries(V).every(([n, v]) => v.players.filter(p => p.role && p.name !== n && !(v.me.role === 'mafia' && false)).length === 0), 'roles stay secret');
const maf = role('mafia'), town = Object.keys(V).filter(n => V[n].me.role !== 'mafia');
if (maf.length) { ok(V[maf[0]].me.partners !== null, 'mafia sees partners list (mafia know each other)'); }
// night actions, including changing your mind
const target = town.find(n => V[n].me.role !== 'doctor') || town[0];
for (const m of maf) { await api('act', { gid, token: T[m], kind: 'kill', t: idx(town[0]) }); const j = await api('act', { gid, token: T[m], kind: 'kill', t: idx(target) }); ok(j.mine.kill === idx(target), m + ' (mafia) changed their pick'); }
for (const d of role('doctor')) { await api('act', { gid, token: T[d], kind: 'save', t: idx(d) }); const j = await api('act', { gid, token: T[d], kind: 'save', t: idx(maf[0] || d) }); ok(j.mine.save === idx(maf[0] || d), d + ' (doctor) changed who they protect'); }
for (const sh of role('sheriff')) { const j = await api('act', { gid, token: T[sh], kind: 'check', t: idx(maf[0] || town[0]) }); ok(j.result && typeof j.result.bad === 'boolean', sh + ' (sheriff) got an answer'); await bad(api('act', { gid, token: T[sh], kind: 'check', t: idx(town[0]) }), /already/, 'sheriff check is final'); }
for (const b of role('bartender')) ok(!!(V[b].mine.info), b + ' (bartender) sees an innocent name');
for (const g of role('gossip')) ok(!!(V[g].mine.info), g + ' (gossip) hears a rumor on night 1');
await bad(api('act', { gid, token: T[town.find(n => V[n].me.role === 'townsperson') || town[0]], kind: 'kill', t: 0 }), /Not now/, 'townsperson cannot kill');
for (const n of Object.keys(T)) { const o = names.filter(x => x !== n); await api('act', { gid, token: T[n], kind: 'sus', t: idx(o[0]) }).catch(e => ok(false, 'sus ' + e.message)); }
await api('chat', { gid, token: T.Leo, room: 'town', text: 'Who did it?' });
await api('whisper', { gid, token: T.Leo, to: idx('Mia'), text: 'I trust you' });
const miaW = await api('state', { gid, token: T.Mia }), samW = await api('state', { gid, token: T.Sam });
ok(miaW.chat.whisper.some(w => w.text === 'I trust you'), 'whisper readable by recipient');
ok(samW.chat.whisper.some(w => w.i === idx('Leo') && w.text === undefined), 'others see a whisper happened, not the words');
await api('act', { gid, token: T.Rick, kind: 'claim', t: 0, role: 'doctor', note: 'trust me' });
ok((await api('state', { gid, token: T.Sam })).players.find(p => p.name === 'Rick').claim.role === 'doctor', 'claims board shows Rick\'s claim');
const ask = await api('ask', { gid, token: T.Amy, text: 'Who is lying?' });
ok(ask.chat.town.some(m => m.vin), 'Ask Vinnie answers in the square');
await bad(api('advance', { gid, token: T.Rick }), /host/, 'only host can skip ahead');

// morning arrives on its own (nobody presses anything): clock moves past 8am, any phone opening the app resolves it
await toEnd(T.Sam); s = await api('state', { gid, token: T.Sam });
ok(s.phase.kind === 'day', 'morning comes on its own when time is up');
const morning = s.events.find(e => e.type === 'morning'); console.log('     morning: victim', morning.victim == null ? 'none' : names[morning.victim]);
await sleep(1200); s = await api('state', { gid, token: T.Sam }); ok(!!s.events.find(e => e.type === 'morning').ai, 'Vinnie wrote the morning paper (in the background)');
for (const n of Object.keys(T)) V[n] = await api('state', { gid, token: T[n] });
const alive = n => V.Justin.players.find(p => p.name === n).alive, live = Object.keys(T).filter(alive);
const dead = Object.keys(T).find(n => !alive(n));
// trials
const busy = new Set((V.Justin.acc || []).flatMap(a => [a.t, a.by, a.sec])); const free = live.filter(n => !busy.has(idx(n))); const [a1, a2] = free; const accused = free.find(n => n !== a1 && n !== a2); console.log('     AI already accused:', (V.Justin.acc||[]).length);
await bad(api('act', { gid, token: T[a1], kind: 'vote', t: idx(accused) }), /on trial/, 'cannot vote for someone not on trial');
await api('act', { gid, token: T[a1], kind: 'accuse', t: idx(accused) });
await bad(api('act', { gid, token: T[a1], kind: 'second', t: idx(accused) }), /Someone else/, 'cannot second your own accusation');
const sec = await api('act', { gid, token: T[a2], kind: 'second', t: idx(accused) }); ok(sec.result && sec.result.trial === idx(accused), accused + ' is on trial');
await api('act', { gid, token: T[a2], kind: 'vote', t: -1 }); const cv = await api('act', { gid, token: T[a2], kind: 'vote', t: idx(accused) }); ok(cv.mine.vote === idx(accused), 'vote can be changed');
for (const n of live.filter(n => n !== accused)) await api('act', { gid, token: T[n], kind: 'vote', t: idx(accused) }).catch(() => {});
const mayor = role('mayor').find(alive);
if (mayor && mayor !== accused) { const p = await api('act', { gid, token: T[mayor], kind: 'pardon', t: idx(accused) }); ok(p.pardon && p.pardon.t === idx(accused), 'Mayor pardon works'); await bad(api('act', { gid, token: T[mayor], kind: 'pardon', t: idx(accused) }), /once/, 'pardon only once'); }
if (dead) { await bad(api('chat', { gid, token: T[dead], room: 'town', text: 'boo' }), /Ghosts/, 'ghosts cannot talk in the square'); await api('chat', { gid, token: T[dead], room: 'ghost', text: 'boo' }); const gv = await api('act', { gid, token: T[dead], kind: 'vote', t: idx(accused) }); ok(gv.mine.vote === idx(accused), 'ghost vote cast'); const gs = await api('state', { gid, token: T[dead] }); ok(!!gs.behind, 'ghost sees behind the scenes'); }
await toEnd(T.Justin); s = await api('state', { gid, token: T.Justin });
const verdict = s.events.find(e => e.type === 'verdict'); ok(!!verdict, 'vote closes on its own at the deadline');
console.log('     verdict:', verdict.v >= 0 ? names[verdict.v] + (verdict.pardon ? ' (pardoned)' : ' out') : 'nobody', '| status', s.status, s.phase.kind);

// drop-offs: Sam stops opening the app for two phases; Justin (host) too -> host passes on
const active = Object.keys(T).filter(n => n !== 'Sam' && n !== 'Justin');
for (let k = 0; k < 3 && s.status === 'live'; k++) { for (const n of active) await api('state', { gid, token: T[n] }); await skew(13); s = await api('state', { gid, token: T[active[0]] }); }
const samP = s.players.find(p => p.name === 'Sam');
ok(samP.left || !samP.alive, 'player who stopped opening the app leaves town (' + (samP.left ? 'left' : 'dead') + ')');
ok(s.status !== 'live' || !s.players.find(p => p.name === 'Justin').host, 'host role passes on when host goes missing');

// play it out with the host button and the timer endpoint
let guard = 0;
while (s.status === 'live' && guard++ < 20) {
  const ht = Object.entries(T).find(([n]) => s.players.find(p => p.name === n && p.host)); const hv = await api('state', { gid, token: ht[1] });
  for (const n of Object.keys(T)) { const v = await api('state', { gid, token: T[n] }).catch(() => null); if (!v || !v.me.alive || v.status !== 'live') continue; const o = v.players.filter(p => p.alive && p.i !== v.me.i);
    if (v.phase.kind === 'night' && v.me.role === 'mafia') await api('act', { gid, token: T[n], kind: 'kill', t: o.find(p => !maf.includes(p.name))?.i ?? o[0].i }).catch(() => {});
    if (v.phase.kind === 'day') { const acc = (v.acc || []).find(a => a.sec == null && a.by !== v.me.i); if (acc) await api('act', { gid, token: T[n], kind: 'second', t: acc.t }).catch(() => {}); else await api('act', { gid, token: T[n], kind: 'accuse', t: o[0].i }).catch(() => {}); const v2 = await api('state', { gid, token: T[n] }); const tr = (v2.acc || []).filter(a => a.sec != null && a.t !== v.me.i); if (tr.length) await api('act', { gid, token: T[n], kind: 'vote', t: tr[0].t }).catch(() => {}); } }
  if (guard % 2) { await api('advance', { gid, token: ht[1] }); } else { await skew(13); await fetch(B + '/api/r?a=tick'); }
  s = await api('state', { gid, token: ht[1] });
}
ok(s.status === 'over', 'game reaches the end: ' + s.winner);
await api('state', { gid, token: T.Rick }); await sleep(2500); s = await api('state', { gid, token: T.Rick });
ok(s.players.every(p => p.role), 'everyone\'s role revealed at the end');
ok(!!s.events.find(e => e.type === 'end').ai, 'Vinnie wrote the final recap');
ok(Array.isArray(s.log) && s.log.length > 1, 'full night-by-night log available for the results');
await bad(api('act', { gid, token: T.Rick, kind: 'vote', t: 0 }), /not running/, 'no actions after the end');
console.log('     end event:', JSON.stringify(s.events.find(e => e.type === 'end')).slice(0, 200));
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
