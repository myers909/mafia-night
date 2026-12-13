// Turns plain English into Italian-American "accent spelling" for the voice only (captions keep the plain text).
// Voices follow spelling more than instructions, so "Mafia numbah one, open ya eyes" sounds far thicker than a note asking for an accent.
// Deterministic: the same sentence always comes out the same, so recordings can be cached and reused.
const WORDS = {
  the: 'da', this: 'dis', that: 'dat', these: 'dese', those: 'dose', them: 'dem', there: 'dere', they: 'dey', their: 'deir', then: 'den',
  other: 'udda', another: 'anudda', brother: 'brudda', mother: 'mudda', father: 'fadda', together: 'togedda', whatever: 'whatevah',
  nothing: "nuttin'", something: "somethin'", everything: "everyting", anything: "anyting", thing: 'ting', things: 'tings',
  think: 'tink', three: 'tree', with: 'wit', without: 'witout', you: 'ya', your: 'ya', yourself: 'yaself', for: 'fuh',
  number: 'numbah', never: 'nevah', forever: 'forevah', over: 'ovah', remember: 'rememba', murder: 'moidah', water: 'wadda',
  sister: 'sistah', dinner: 'dinnah', better: 'bettah', matter: 'mattah', after: 'aftah', here: 'heah', were: 'were',
  going: "goin'", through: 'tru', every: 'evry', everyone: 'evrybody', everybody: 'evrybody', just: 'jus', nothing_: '', about: "'bout", because: "'cause", little: 'little', old: 'ol\'', and: "an'",
};
const ITAL_END = ['. Capisce?', '. Capisce?', ', my friend.', '. Bene.', ', eh?'];
const ITAL_START = ['Ey, ', 'Listen, ', 'Madonna, ', 'Ay, '];
function hash(s) { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }
const keepCase = (src, out) => src[0] === src[0].toUpperCase() && src[0] !== src[0].toLowerCase() ? out[0].toUpperCase() + out.slice(1) : out;

export function accentify(text) {
  let t = text.replace(/\bgoing to\b/gi, 'gonna').replace(/\bwant to\b/gi, 'wanna').replace(/\bgot to\b/gi, 'gotta').replace(/\bdid not\b/gi, "didn't").replace(/\bdo not\b/gi, "don't").replace(/\bis not\b/gi, "ain't")
    .replace(/\b[A-Za-z']+\b/g, w => {
    const lw = w.toLowerCase();
    if (WORDS[lw]) return keepCase(w, WORDS[lw]);
    if (lw.length > 5 && lw.endsWith('ing')) return keepCase(w, lw.slice(0, -1) + "'");          // walking -> walkin'
    if (lw.length > 5 && /[^aeiou]er$/.test(lw) && !/^(ever|under|enter|offer|order|power)$/.test(lw)) return keepCase(w, lw.slice(0, -2) + 'ah');
    return w;
  });
  // a sprinkle of Italian, never on every line, and always the same for the same sentence
  const h = hash(text), words = text.split(/\s+/).length;
  if (words >= 3 && h % 4 === 0) { const first = t.split(/[\s,]/)[0]; t = ITAL_START[(h >>> 4) % ITAL_START.length] + (/^(Da|Dis|Dat|Dey|Dere|Den|Open|Close|Everyone|Evrybody|Somebody|Nobody|It|We|Ya|Time|Now|Last|Tonight|Good)$/.test(first) ? t[0].toLowerCase() + t.slice(1) : t); }
  if (/\?$/.test(t) && h % 3 === 0) t = t.replace(/\?$/, ', eh?');
  else if (/[.!]$/.test(t) && words >= 3 && h % 3 === 1) t = t.replace(/[.!]$/, '') + ITAL_END[(h >>> 8) % ITAL_END.length];
  return t;
}
