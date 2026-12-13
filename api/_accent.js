// Turns plain English into light Italian-American "accent spelling" for the voice only (captions keep the plain text).
// Kept moderate on purpose: a handful of key words and the odd Italian touch. Too many respellings sound robotic.
// Deterministic: the same sentence always comes out the same, so recordings can be cached and reused.
const WORDS = {
  this: 'dis', that: 'dat', these: 'dese', those: 'dose', them: 'dem', they: 'dey', there: 'dere',
  you: 'ya', your: 'ya', number: 'numbah', never: 'nevah', forever: 'forevah', nothing: "nuttin'", something: "somethin'",
  thing: 'ting', things: 'tings', think: 'tink', with: 'wit', brother: 'brudda', mother: 'mudda', father: 'fadda',
};
const ITAL_END = ['. Capisce?', ', eh?', ', my friend.'];
function hash(s) { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }
const keepCase = (src, out) => src[0] === src[0].toUpperCase() && src[0] !== src[0].toLowerCase() ? out[0].toUpperCase() + out.slice(1) : out;

export function accentify(text) {
  let t = text.replace(/\bgoing to\b/gi, 'gonna').replace(/\bwant to\b/gi, 'wanna')
    .replace(/\b[A-Za-z']+\b/g, w => {
      const lw = w.toLowerCase();
      if (WORDS[lw]) return keepCase(w, WORDS[lw]);
      if (lw.length > 6 && lw.endsWith('ing')) return keepCase(w, lw.slice(0, -1) + "'");   // walking -> walkin'
      return w;
    });
  // now and then, a touch of Italian at the end of a line
  const h = hash(text), words = text.split(/\s+/).length;
  if (words >= 4 && h % 6 === 1) t = t.replace(/[.!?]$/, '') + ITAL_END[(h >>> 8) % ITAL_END.length];
  return t;
}
