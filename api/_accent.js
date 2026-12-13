// Turns plain English into light Italian-American "accent spelling" for the voice only (captions keep the plain text).
// Kept moderate on purpose: a handful of key words and the odd Italian touch. Too many respellings sound robotic.
// Deterministic: the same sentence always comes out the same, so recordings can be cached and reused.
const WORDS = {
  you: 'ya', your: 'ya', number: 'numbah', forever: 'forevah', nothing: "nuttin'", something: "somethin'",
};
// everyday contractions: casual grammar sounds like a real guy talking, not a script being read
const CASUAL = [[/\bdid not\b/gi, "didn't"], [/\bdo not\b/gi, "don't"], [/\bdoes not\b/gi, "doesn't"], [/\bis not\b/gi, "isn't"], [/\bare not\b/gi, "aren't"],
  [/\bwas not\b/gi, "wasn't"], [/\bcannot\b/gi, "can't"], [/\bwill not\b/gi, "won't"], [/\bI will\b/g, "I'll"], [/\bI am\b(?=\s+\w)/g, "I'm"], [/\byou are\b(?=\s+\w)/gi, "you're"],
  [/\bit is\b(?=\s+\w)/gi, "it's"], [/\bthat is\b(?=\s+\w)/gi, "that's"], [/\bwhat is\b(?=\s+\w)/gi, "what's"], [/\bwho is\b(?=\s+\w)/gi, "who's"], [/\bthey are\b(?=\s+\w)/gi, "they're"], [/\bwe are\b(?=\s+\w)/gi, "we're"],
  [/\bgoing to\b/gi, 'gonna'], [/\bwant to\b/gi, 'wanna'], [/\bgot to\b/gi, 'gotta'], [/\blet us\b/gi, "let's"], [/\bhave not\b/gi, "haven't"]];
const ITAL_END = ['. Capisce?', ', eh?', ', my friend.'];
function hash(s) { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }
const keepCase = (src, out) => src[0] === src[0].toUpperCase() && src[0] !== src[0].toLowerCase() ? out[0].toUpperCase() + out.slice(1) : out;

export function accentify(text) {
  let t = CASUAL.reduce((x, [re, to]) => x.replace(re, m => m[0] === m[0].toUpperCase() ? to[0].toUpperCase() + to.slice(1) : to), text)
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
