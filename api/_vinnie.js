// Vinnie's AI writer. A small, fast Claude model writes the morning paper, verdicts and the final recap
// from PUBLIC facts only (roles are shared only once the game is over). If there is no key, no budget,
// or the model is slow, callers fall back to Vinnie's scripted lines, so the game never waits on it.
import { r } from './_store.js';

const MODEL = 'claude-haiku-5-5';
const DAILY_CAP = 800;            // calls per day across everyone, a hard ceiling on cost
const TONE = {
  feast: 'a cozy small town in the middle of a huge Thanksgiving feast; gravy, pie and food puns welcome',
  noir: 'a rain-soaked 1940s city of fedoras, jazz and back alleys',
  silly: 'a ridiculous cartoon town where everything is a little absurd',
};
const FACT = { dish: 'the dish they always bring', talent: 'their secret talent', fear: 'what they are secretly afraid of', phrase: 'what they say way too often', pocket: 'what is always in their pocket', snack: 'their midnight snack', song: 'their karaoke song' };

const KEY = () => process.env.ANTHROPIC_API_KEY || process.env.anthropic_api_key || '';
export let lastErr = '';
export const aiOn = () => !!KEY() || !!globalThis.__mnFakeAI;

const cut = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
const list = a => a.length ? a.join(', ') : 'nobody';

function system(town, flavor, over) {
  return `You are Vinnie, the narrator of Mafia Night, a party game played by a group of friends. You talk like a 1940s radio crime announcer: punchy, wry, a little menacing, always family friendly (no swearing, nothing graphic or cruel).
The town is ${town}: ${TONE[flavor] || TONE.noir}.
Everything you write is read aloud by a text-to-speech voice, so use short plain sentences. No emoji, no markdown, no stage directions, no sound effects in brackets. Write numbers as words.
${over ? 'The game is over, so every secret may now be told.' : `Hard rules while the game is running:
- You only know the public facts you are given. Never reveal, guess, imply or hint at anyone's secret role, or at who is or is not Mafia.
- Do not invent events, claims or quotes.
- You may quote one short line (under twelve words) from the town square, saying who said it.
- You may point out one contradiction between things players said or did in public, without saying who is right.`}
Reply with JSON only, exactly this shape: {"headline":"...","lines":["...","..."]}`;
}

// the public record a narrator could know, built from either the play-apart server state or an in-person game
function factsText(f) {
  const L = [];
  if (f.alive) L.push(`Still alive: ${list(f.alive)}.`);
  if (f.dead && f.dead.length) L.push(`Already gone: ${list(f.dead)}.`);
  if (f.yesterday) L.push(`Yesterday: ${f.yesterday}`);
  if (f.claims && f.claims.length) L.push('Public claims (anyone may be lying):\n' + f.claims.map(c => `- ${c}`).join('\n'));
  if (f.chat && f.chat.length) L.push('Town square, oldest first:\n' + f.chat.map(c => `- ${c}`).join('\n'));
  if (f.truth) L.push('The whole truth, now that the game is over:\n' + f.truth);
  return L.join('\n\n');
}

export function prompt(kind, f) {
  const over = kind === 'end';
  let ask = '';
  if (kind === 'morning') {
    ask = f.victim
      ? `It is the morning of day ${f.n}. ${f.victim.name} was killed in the night.${f.victim.fact ? ` A fun fact about them, ${FACT[f.victim.pk] || 'about them'}: "${f.victim.fact}". Work it into their send-off if it fits.` : ''} Name ${f.victim.name} in your first sentence. Do not say what their role was.`
      : `It is the morning of day ${f.n}. Nobody died in the night, and nobody knows why. Do not speculate about a doctor or the Mafia disagreeing.`;
    if (f.left && f.left.length) ask += ` Also, ${list(f.left)} left town on business, having vanished for two days.`;
    ask += '\nWrite a newspaper headline of at most six words, and two to four lines Vinnie says to open the day. Stir up suspicion using the public record.';
  } else if (kind === 'verdict') {
    ask = `It is the evening of day ${f.n}. ${f.verdict} Write a headline of at most six words and two or three lines announcing it, with suspense. Do not say whether anyone was Mafia.`;
  } else if (kind === 'end') {
    ask = `The game just ended. ${f.result} Write an epic headline of at most seven words and four to six lines retelling how it really went: the best lie, the closest call, the turning point. Name names. Be funny, and make the Mafia's tricks sound legendary.`;
  } else if (kind === 'ask') {
    ask = `${f.asker} asks you, in front of the whole town: "${f.question}". Answer in one to three lines using only the public record. If the answer would need secret information, say so with style and give nothing away. Use "headline" for a three word summary.`;
  }
  return { system: system(f.town, f.flavor, over), user: `${factsText(f)}\n\n${ask}` };
}

async function overBudget() {
  try {
    const key = 'mn:ai:' + new Date().toISOString().slice(0, 10);
    const n = await r('INCR', key); if (n === 1) await r('EXPIRE', key, 2 * 24 * 3600);
    return n > DAILY_CAP;
  } catch { return false; }
}

export async function write(kind, facts, { timeout = 7000, max = 420 } = {}) {
  if (!aiOn()) return null;
  if (await overBudget()) { lastErr = 'daily cap reached'; return null; }
  const { system: sys, user } = prompt(kind, facts);
  try {
    let text;
    if (globalThis.__mnFakeAI) text = await globalThis.__mnFakeAI(kind, sys, user);
    else {
      const ac = new AbortController(), t = setTimeout(() => ac.abort(), timeout);
      try {
        const res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST', signal: ac.signal,
          headers: { 'content-type': 'application/json', 'x-api-key': KEY(), 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({ model: MODEL, max_tokens: max + 1200, output_config: { effort: 'low' }, system: sys, messages: [{ role: 'user', content: user }] }),
        });
        if (!res.ok) { lastErr = `${res.status} ${(await res.text()).slice(0, 240)}`; console.error('vinnie ai', lastErr); return null; }
        const j = await res.json(); text = (j.content || []).map(c => c.text || '').join('');
        if (!text) lastErr = `empty: stop=${j.stop_reason} types=${(j.content || []).map(c => c.type).join(',')} usage=${JSON.stringify(j.usage || {}).slice(0, 120)}`;
      } finally { clearTimeout(t); }
    }
    const out = parse(text); if (!out && text) lastErr = 'unreadable reply: ' + String(text).slice(0, 160); return out;
  } catch (e) { lastErr = e.name === 'AbortError' ? 'timeout' : e.message; console.error('vinnie ai', e.name === 'AbortError' ? 'timeout' : e.message); return null; }
}

export function parse(text) {
  const m = String(text || '').match(/\{[\s\S]*\}/); if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    const lines = (Array.isArray(j.lines) ? j.lines : []).map(x => cut(x, 320)).filter(Boolean).slice(0, 6);
    if (!lines.length) return null;
    return { h: cut(j.headline, 60).replace(/[.]+$/, ''), l: lines };
  } catch { return null; }
}

// ---------- facts from a play-apart game (server state) ----------
export function factsFromState(st, e, chat) {
  const P = st.players, nm = i => (P[i] || {}).name || 'someone';
  const f = { town: { feast: 'Gravy Falls', noir: 'Palermo Falls', silly: 'Lower Snickerdoodle' }[st.settings.flavor] || 'Palermo Falls', flavor: st.settings.flavor, n: e.n };
  f.alive = P.filter(p => p.alive).map(p => p.name);
  f.dead = P.filter((p, i) => !p.alive && i !== e.victim && i !== e.v).map(p => p.name + (p.left ? ' (left town)' : ''));
  f.claims = P.filter(p => p.alive && p.claim).map(p => `${p.name} claims to be the ${p.claim.role}${p.claim.note ? ': "' + cut(p.claim.note, 80) + '"' : ''}`)
    .concat(P.filter(p => p.revealed).map(p => `${p.name} is proven to be the ${p.revealed}`));
  f.chat = (chat || []).slice(-40).map(c => `${cut(c.name, 24)}: ${cut(c.text, 160)}`);
  const last = st.log.filter(l => l.votes).slice(-1)[0];
  if (last && e.type === 'morning') {
    const acc = (last.acc || []).map(a => `${nm(a.by)} accused ${nm(a.t)}${a.sec != null ? `, ${nm(a.sec)} seconded` : ''}`);
    f.yesterday = `${acc.length ? acc.join('; ') + '. ' : ''}Votes: ${last.votes.map(v => `${v.who}${v.g ? ' (ghost)' : ''} for ${v.t < 0 ? 'no one' : nm(v.t)}`).join(', ') || 'none'}. ${last.vote >= 0 ? `${nm(last.vote)} was ${last.pardon ? 'pardoned by the Mayor' : 'voted out'}.` : 'Nobody was voted out.'}`;
  }
  if (e.type === 'morning') {
    if (e.victim != null) f.victim = { name: nm(e.victim), pk: e.pk, fact: cut(e.pa, 40) };
    f.left = (e.left || []).map(nm);
  }
  if (e.type === 'verdict') {
    const L = st.log[st.log.length - 1] || {};
    const tally = (e.tally || []).map(t => `${t.t < 0 ? 'no one' : nm(t.t)}: ${t.c}`).join(', ');
    f.verdict = (e.pardon ? `The town voted out ${nm(e.v)}, but the Mayor, ${nm(e.pardon.m)}, pardoned them, so they stay.` : e.v >= 0 ? `The town voted out ${nm(e.v)}. Their role stays secret.` : e.tie ? 'It was a tie, so nobody leaves.' : e.trials === 0 ? 'Nobody was put on trial, so nobody could be voted out.' : 'Nobody got enough votes. Nobody leaves.')
      + (tally ? ` The count: ${tally}.` : '') + ((L.acc || []).length ? ` Accusations today: ${(L.acc || []).map(a => `${nm(a.by)} accused ${nm(a.t)}`).join('; ')}.` : '');
  }
  if (e.type === 'end') {
    f.result = { town: 'The town caught every Mafia member.', mafia: 'The Mafia took over the town.', jester: 'The Jester got voted out and wins.', none: 'The host called the game off.' }[st.winner] || '';
    f.truth = P.map(p => `${p.name}: ${p.role === 'mafia' ? 'Mafia #' + p.num : p.role}${p.alive ? '' : ' (died)'}`).join('\n') + '\n' +
      st.log.map(l => `Night ${l.night}: Mafia picks ${(l.picks || []).map(x => `${x.name}->${nm(x.t)}`).join(', ') || 'none'}; doctor protected ${l.save != null ? nm(l.save) : 'nobody'}; sheriff checked ${l.check ? nm(l.check.t) + (l.check.bad ? ' (Mafia!)' : ' (clean)') : 'nobody'}; result ${l.out || '?'}${l.votes ? `. Day ${l.night}: ${l.vote >= 0 ? nm(l.vote) + (l.pardon ? ' pardoned' : ' voted out') : 'nobody voted out'}` : ''}.`).join('\n');
  }
  return f;
}

// ---------- facts sent by an in-person game's narrator device (checked and trimmed) ----------
export function factsFromClient(d) {
  const arr = (a, n, m) => (Array.isArray(a) ? a : []).slice(0, n).map(x => cut(x, m)).filter(Boolean);
  const f = { town: cut(d.town, 40) || 'Gravy Falls', flavor: ['feast', 'noir', 'silly'].includes(d.flavor) ? d.flavor : 'noir', n: Math.max(1, Math.min(40, +d.n || 1)) };
  f.alive = arr(d.alive, 30, 24); f.dead = arr(d.dead, 30, 40); f.claims = []; f.chat = [];
  if (d.yesterday) f.yesterday = cut(d.yesterday, 600);
  if (d.victim && d.victim.name) f.victim = { name: cut(d.victim.name, 24), pk: cut(d.victim.pk, 12), fact: cut(d.victim.fact, 40) };
  if (d.verdict) f.verdict = cut(d.verdict, 400);
  if (d.result) f.result = cut(d.result, 200);
  if (d.truth) f.truth = String(d.truth).split('\n').map(x => cut(x, 300)).filter(Boolean).slice(0, 40).join('\n');
  return f;
}
