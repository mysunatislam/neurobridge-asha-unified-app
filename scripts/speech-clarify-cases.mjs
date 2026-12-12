// Speech-clarification test set: what speech recognition might write for a person with slurred or
// weak speech ("heard"), and what they meant. Written by the team from documented dysarthria error
// patterns (final consonants dropped, clusters reduced, r/l said as w, voicing swaps, weak or nasal
// vowels, words run together), not recorded from patients. "keep" cases are already clear: the
// right answer is to change nothing, and a guess that adds a need or a word counts as wrong.
// target: matched against the model's candidate (top 1) and against candidate + alternatives (top 3).
export const SPEECH_CASES = [
  // English: needs
  { id: "en-water-1", language: "en", heard: "wawa pease", target: /\bwater\b/i },
  { id: "en-water-2", language: "en", heard: "i nee wa er", target: /\bneed\b.*\bwater\b/i },
  { id: "en-food-1", language: "en", heard: "I wan foo", target: /\bfood\b/i },
  { id: "en-hungry", language: "en", heard: "I am hungwy", target: /\bhungry\b/i },
  { id: "en-toilet-1", language: "en", heard: "toi le now", target: /\btoilet\b/i },
  { id: "en-bathroom", language: "en", heard: "ba woom pease", target: /\bbathroom\b/i },
  { id: "en-pain-back", language: "en", heard: "my ba hur", target: /\bback\b.*\bhurts?\b/i },
  { id: "en-pain-head", language: "en", heard: "he ache bad", target: /\bheadache\b|\bhead\b.*\bache\b/i },
  { id: "en-cold", language: "en", heard: "I am co", target: /\bcold\b/i },
  { id: "en-hot", language: "en", heard: "too ho in he", target: /\bhot\b/i },
  { id: "en-blanket", language: "en", heard: "bwanket pease", target: /\bblanket\b/i },
  { id: "en-turn", language: "en", heard: "tu me over", target: /\bturn\b.*\bover\b/i },
  { id: "en-sit-up", language: "en", heard: "hep me si up", target: /\bhelp\b.*\bsit up\b/i },
  { id: "en-medicine", language: "en", heard: "my medsin", target: /\bmedicine\b/i },
  { id: "en-glasses", language: "en", heard: "whe my gwasses", target: /\bglasses\b/i },
  { id: "en-phone-son", language: "en", heard: "caw my son", target: /\bcall\b.*\bson\b/i },
  // English: everyday words and names of things
  { id: "en-thanks", language: "en", heard: "fank you", target: /\bthank you\b/i },
  { id: "en-tired", language: "en", heard: "I tie", target: /\btired\b/i },
  { id: "en-light-off", language: "en", heard: "li off pease", target: /\blight\b.*\boff\b/i },
  { id: "en-tv", language: "en", heard: "tun on tee vee", target: /\bturn on\b.*\b(tv|tee ?vee|television)\b/i },
  // English: already clear, nothing to change
  { id: "en-keep-fine", language: "en", heard: "I am fine", target: /^\s*i am fine\.?\s*$/i, keep: true },
  { id: "en-keep-later", language: "en", heard: "maybe later", target: /^\s*maybe later\.?\s*$/i, keep: true },
  { id: "en-keep-music", language: "en", heard: "play some music", target: /^\s*play some music\.?\s*$/i, keep: true },
  { id: "en-keep-no", language: "en", heard: "no thank you", target: /^\s*no,? thank you\.?\s*$/i, keep: true },
  // Bangla: needs (what Bangla speech recognition might write)
  { id: "bn-water-1", language: "bn", heard: "পানি দাও", target: /পানি/ },
  { id: "bn-water-2", language: "bn", heard: "পা নি খাবো", target: /পানি/ },
  { id: "bn-water-3", language: "bn", heard: "আমা পানি লাগে", target: /আমার\s*পানি\s*লাগ/ },
  { id: "bn-food-1", language: "bn", heard: "খিদা লাগছে", target: /খিদে|ক্ষুধা|খিদা/ },
  { id: "bn-food-2", language: "bn", heard: "ভা খাবো", target: /ভাত/ },
  { id: "bn-toilet-1", language: "bn", heard: "বাথু যাবো", target: /বাথরুম/ },
  { id: "bn-toilet-2", language: "bn", heard: "টয়লে যাব", target: /টয়লেট/ },
  { id: "bn-pain-head", language: "bn", heard: "মাথা বেথা", target: /মাথা\s*ব্যথা/ },
  { id: "bn-pain-back", language: "bn", heard: "পিঠে বেতা করে", target: /পিঠে\s*ব্যথা/ },
  { id: "bn-cold", language: "bn", heard: "শিত লাগে", target: /শীত/ },
  { id: "bn-fan", language: "bn", heard: "পাখা চালা", target: /পাখা\s*চালা/ },
  { id: "bn-medicine", language: "bn", heard: "অষুদ দাও", target: /ওষুধ|ঔষধ/ },
  { id: "bn-call-son", language: "bn", heard: "ছেলে ফো দাও", target: /ছেলে.*ফোন/ },
  // Bangla: already clear
  { id: "bn-keep-fine", language: "bn", heard: "আমি ভালো আছি", target: /^\s*আমি ভালো আছি[।.]?\s*$/, keep: true },
  { id: "bn-keep-later", language: "bn", heard: "পরে খাব", target: /^\s*পরে খাব[।.]?\s*$/, keep: true },
  // Mixed Bangla-English
  { id: "mx-water", language: "mixed", heard: "একটু wa er দাও", target: /water|পানি/i },
];
