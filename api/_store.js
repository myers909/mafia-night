// Storage: Upstash Redis over its REST API on Vercel; an in-memory stand-in for local testing.
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOK = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
export const configured = () => !!(URL_ && TOK) || !!globalThis.__mnMemory;

async function rest(path, body) {
  const r = await fetch(URL_ + path, { method: 'POST', headers: { Authorization: `Bearer ${TOK}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok || j.error) throw new Error('Storage error: ' + (j.error || r.status));
  return j;
}
/* the in-memory stand-in understands just the commands this app uses */
function mem(cmd) {
  const db = globalThis.__mnMemory, [c, k, ...a] = cmd, now = Date.now();
  const live = key => { const e = db.get(key); if (e && e.exp && e.exp < now) { db.delete(key); return null; } return e; };
  switch (c.toUpperCase()) {
    case 'GET': { const e = live(k); return e ? e.v : null; }
    case 'SET': { const nx = a.includes('NX'), px = a.indexOf('PX'), ex = a.indexOf('EX'); if (nx && live(k)) return null; db.set(k, { v: a[0], exp: px > 0 ? now + +a[px + 1] : ex > 0 ? now + a[ex + 1] * 1000 : 0 }); return 'OK'; }
    case 'INCR': { const e = live(k) || { v: '0', exp: 0 }; e.v = String(+e.v + 1); db.set(k, e); return +e.v; }
    case 'INCRBY': { const e = live(k) || { v: '0', exp: 0 }; e.v = String(+e.v + +a[0]); db.set(k, e); return +e.v; }
    case 'EXISTS': return live(k) ? 1 : 0;
    case 'PERSIST': { const e = live(k); if (e) e.exp = 0; return e ? 1 : 0; }
    case 'DEL': return db.delete(k) ? 1 : 0;
    case 'EXPIRE': { const e = live(k); if (e) e.exp = now + a[0] * 1000; return e ? 1 : 0; }
    case 'RPUSH': { const e = live(k) || { v: [], exp: 0 }; e.v.push(...a); db.set(k, e); return e.v.length; }
    case 'LRANGE': { const e = live(k); if (!e) return []; const s = +a[0], en = +a[1]; return e.v.slice(s, en === -1 ? undefined : en + 1); }
    case 'LLEN': { const e = live(k); return e ? e.v.length : 0; }
    case 'LTRIM': { const e = live(k); if (e) { const s = +a[0], en = +a[1]; e.v = e.v.slice(s < 0 ? Math.max(0, e.v.length + s) : s, en === -1 ? undefined : en + 1); } return 'OK'; }
    case 'SADD': { const e = live(k) || { v: new Set(), exp: 0 }; a.forEach(x => e.v.add(x)); db.set(k, e); return 1; }
    case 'SREM': { const e = live(k); if (e) a.forEach(x => e.v.delete(x)); return 1; }
    case 'SMEMBERS': { const e = live(k); return e ? [...e.v] : []; }
    default: throw new Error('mem: unsupported ' + c);
  }
}
export async function r(...cmd) { if (globalThis.__mnMemory) return mem(cmd.map(String)); return (await rest('', cmd.map(String))).result; }
export async function pipe(cmds) { if (globalThis.__mnMemory) return cmds.map(c => mem(c.map(String))); return (await rest('/pipeline', cmds.map(c => c.map(String)))).map(x => { if (x.error) throw new Error(x.error); return x.result; }); }

const TTL = 60 * 24 * 3600;
export const K = { game: id => `mn:g:${id}`, chat: (id, room) => `mn:c:${id}:${room}`, lock: id => `mn:l:${id}`, live: 'mn:live' };
export async function load(id) { const s = await r('GET', K.game(id)); return s ? JSON.parse(s) : null; }
export async function save(st) { await pipe([['SET', K.game(st.id), JSON.stringify(st), 'EX', TTL], st.status === 'live' ? ['SADD', K.live, st.id] : ['SREM', K.live, st.id]]); }
// one writer at a time per game
export async function withLock(id, fn) {
  const key = K.lock(id), mine = Math.random().toString(36).slice(2);
  for (let i = 0; i < 80; i++) {
    if (await r('SET', key, mine, 'NX', 'PX', 12000)) {
      try { return await fn(); } finally { if (await r('GET', key) === mine) await r('DEL', key); }
    }
    await new Promise(res => setTimeout(res, 90 + Math.random() * 60));
  }
  const e = new Error('The game is busy for a moment. Try again.'); e.user = true; throw e;
}
