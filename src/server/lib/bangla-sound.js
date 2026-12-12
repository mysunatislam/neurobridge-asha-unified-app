// Bangla typed in Latin letters ("pani chai", "kivabe") has no fixed spelling. Both scripts are
// reduced to a consonant sound skeleton so the two meet: vowels dropped, aspiration dropped
// (kh, bh -> k, b), letters that sound alike merged (sh/s, v/w/b, z/j, ph/f/p, c/k except ch).
// "polok" and "পলক" both give "plk"; "kibhabe", "kivabe" and "কীভাবে" give "kbb".
const BN = {
  "ক": "k", "খ": "k", "গ": "g", "ঘ": "g", "ঙ": "n", "চ": "C", "ছ": "C", "জ": "j", "ঝ": "j", "ঞ": "n",
  "ট": "t", "ঠ": "t", "ড": "d", "ঢ": "d", "ণ": "n", "ত": "t", "থ": "t", "দ": "d", "ধ": "d", "ন": "n",
  "প": "p", "ফ": "p", "ব": "b", "ভ": "b", "ম": "m", "য": "j", "র": "r", "ল": "l", "শ": "s", "ষ": "s",
  "স": "s", "হ": "h", "ড়": "r", "ঢ়": "r", "ৎ": "t", "ং": "n", "ঃ": "",
};
/** Sound skeleton of one Bangla-script word. */
export function bnSkeleton(word) {
  let out = "";
  // য়, ড়, ঢ় are stored as a letter plus a dot (়): য় is a vowel glide, ড় and ঢ় are r.
  const w = word.normalize("NFD").replace(/য়/g, "").replace(/[ডঢ]়/g, "র");
  for (const ch of w) {
    // য-ফলা after a consonant (্য) is a vowel sound; a lone য (as in যাবে) is j.
    if (ch === "য" && out && /্$/.test(out)) { out = out.slice(0, -1); continue; }
    if (ch === "্") { out += "্"; continue; }
    if (BN[ch] !== undefined) out = out.replace(/্$/, "") + BN[ch];
  }
  return out.replace(/্/g, "").replace(/(.)\1+/g, "$1");
}
/** Sound skeleton of one Latin-letter word. */
export function latinSkeleton(word) {
  let w = word.toLowerCase().replace(/[^a-z]/g, "");
  w = w.replace(/ch/g, "C").replace(/sh/g, "s").replace(/ph/g, "p").replace(/([bdgjkptC])h/g, "$1");
  w = w.replace(/[cq]/g, "k").replace(/x/g, "ks").replace(/[vw]/g, "b").replace(/z/g, "j").replace(/f/g, "p");
  w = w.replace(/[aeiouy]/g, "");
  return w.replace(/(.)\1+/g, "$1");
}

// Common Bangla question and function words as typed in Latin letters. A Latin-letter question with
// one of them is treated as Bangla (none of these is an everyday English word).
const ROMAN_BN_WORDS = new Set(
  "ki keno kivabe kibhabe kemon kothay koto ami amar tumi apni na ba diye theke jonno kore korbo korte jay hoy hobe pare".split(" "),
);
export const looksLikeRomanBangla = (text) =>
  (String(text).toLowerCase().match(/[a-z]+/g) || []).some((w) => ROMAN_BN_WORDS.has(w));
