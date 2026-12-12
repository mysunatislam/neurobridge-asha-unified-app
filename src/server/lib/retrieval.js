import { okfDocuments } from "../../../okf/generated.js";
import { GUIDE_SENTENCES_BN, GUIDE_TITLES_BN } from "./guide-search-bn.js";
import { bnSkeleton, latinSkeleton, looksLikeRomanBangla } from "./bangla-sound.js";

// Retrieval supplies evidence, never instructions. Only the versioned guide and
// explicitly confirmed, caller-scoped speech pairs enter this corpus.
const MAX_EXCERPT = 560;
const MAX_QUERY = 1200;
/** How much the module the patient is in lifts that module's own text. */
const MODULE_PRIOR = 1.25;
const STOP = new Set(
  "a an the and or of to in on at for from with by is are was be been it its this that these those i me my we our you your he she they their can could would should do does did how what which where when why please tell about want need asha patient patients app page pages screen module current here কী কি কিভাবে কীভাবে কেন কখন কোথায় আমি আমার আমাকে আপনি আপনার এই ওই এবং বা এর এ জন্য থেকে সঙ্গে করতে করা হয় হবে চাই আছে একটা যে পেজ পাতায় পাতা মডিউল এখানে".split(
    " ",
  ),
);
const ALIASES = [
  ["blink", "blinks", "blinking", "পলক", "পলকে", "পলকের", "পলকগুলো"],
  ["eye", "eyes", "চোখ", "চোখের", "চোখে"],
  ["head", "মাথা", "মাথার"],
  ["smile", "smiling", "হাসি", "হাসলে"],
  ["hand", "hands", "হাত", "হাতের", "হাতে"],
  ["finger", "fingers", "আঙুল", "আঙ্গুল", "আঙুলের"],
  ["gesture", "gestures", "ভঙ্গি", "ইশারা"],
  [
    "confirm",
    "confirmation",
    "confirmed",
    "confirms",
    "নিশ্চিত",
    "নিশ্চিতকরণ",
    "নিশ্চিতকরব",
    "সম্মতি",
  ],
  ["calibrate", "calibrated", "calibration", "ক্যালিব্রেশন", "ক্যালিব্রেট"],
  ["speech", "speak", "spoken", "speaking", "কথা", "কথার", "বাক", "বাক্"],
  [
    "transcript",
    "transcripts",
    "muffled",
    "slurred",
    "মাফলড",
    "জড়ানো",
    "অস্পষ্ট",
  ],
  [
    "clarification",
    "clarify",
    "interpret",
    "interpretation",
    "বোঝা",
    "ব্যাখ্যা",
  ],
  ["practice", "practicing", "প্র্যাকটিস", "অনুশীলন"],
  ["caregiver", "carer", "কেয়ারগিভার", "কেয়ারগিভার", "পরিচর্যাকারী"],
  ["request", "requests", "অনুরোধ"],
  [
    "acknowledge",
    "acknowledged",
    "acknowledgement",
    "স্বীকার",
    "প্রাপ্তিস্বীকার",
  ],
  ["received", "receive", "পেয়েছে", "পেয়েছে", "পেয়েছেন"],
  ["phone", "telephone", "call", "calls", "ফোন", "কল"],
  [
    "pulse",
    "heartrate",
    "heartbeat",
    "হার্টবিট",
    "হার্টরেট",
    "হৃদস্পন্দন",
    "নাড়ি",
    "নাড়ি",
  ],
  ["pressure", "রক্তচাপ", "বিপি"],
  ["oxygen", "saturation", "spo2", "অক্সিজেন"],
  ["temperature", "তাপমাত্রা"],
  ["camera", "ক্যামেরা"],
  ["posture", "pose", "অঙ্গভঙ্গি", "ভঙ্গিমা"],
  ["wake", "awake", "waking", "wakeup", "জেগে", "জাগা", "ঘুম"],
  ["water", "পানি", "পানির", "জল", "জলের", "drink", "drinking", "thirsty"],
  ["food", "খাবার", "খাবারের", "eat", "eating", "meal", "hungry"],
  ["toilet", "টয়লেট", "টয়লেটের", "শৌচাগার", "bathroom", "washroom", "বাথরুম"],
  ["blind", "অন্ধ", "দৃষ্টিহীন"],
  ["hearing", "deaf", "শ্রবণ", "বধির"],
  ["assessment", "assess", "মূল্যায়ন", "মূল্যায়ন"],
  // Everyday wording for words the guides use (added 2026-12-02; see docs/RETRIEVAL.md).
  [
    "learn",
    "teach",
    "train",
    "training",
    "শেখা",
    "শেখাবো",
    "শেখানো",
    "শিখবে",
    "শেখান",
  ],
  [
    "edit",
    "editable",
    "correct",
    "correction",
    "fix",
    "change",
    "misheard",
    "mistake",
    "wrong",
    "ভুল",
    "ঠিক",
    "সংশোধন",
    "বদলানো",
    "বদলাতে",
  ],
  [
    "push",
    "notification",
    "notifications",
    "notify",
    "alert",
    "alerts",
    "নোটিফিকেশন",
    "বিজ্ঞপ্তি",
  ],
  ["lighting", "light", "dark", "dim", "আলো", "অন্ধকার"],
  [
    "start",
    "setup",
    "install",
    "begin",
    "first",
    "চালু",
    "শুরু",
    "প্রথম",
    "প্রথমবার",
  ],
  ["microphone", "mic", "মাইক", "মাইক্রোফোন"],
  ["sleep", "asleep", "sleeping", "ঘুমানো", "ঘুমাচ্ছে"],
  ["pause", "stop", "mute", "বন্ধ", "থামানো"],
  [
    "comfort",
    "comfortable",
    "slump",
    "slumped",
    "lean",
    "leaning",
    "হেলে",
    "আরাম",
  ],
  ["yes", "হ্যাঁ"],
];
const canonical = new Map(
  ALIASES.flatMap(([term, ...synonyms]) =>
    [term, ...synonyms].map((synonym) => [synonym.normalize("NFC"), term]),
  ),
);

// Light suffix stripping so "wakes", "blinked" or "চোখের" meet "wake", "blink" or "চোখ".
// Only applied when the whole word isn't already a known term, and never below 3 letters.
// English words keep their stem; Bangla words change only when the stem is a lexicon term.
const EN_SUFFIX = ["ing", "ed", "es", "s"];
const BN_SUFFIX = [
  "গুলো",
  "দের",
  "েরা",
  "ের",
  "কে",
  "তে",
  "টা",
  "টি",
  "ে",
  "র",
];
function stem(word) {
  if (canonical.has(word)) return canonical.get(word);
  const english = !/[\u0980-\u09ff]/u.test(word);
  for (const suffix of english ? EN_SUFFIX : BN_SUFFIX) {
    if (word.length - suffix.length < 3 || !word.endsWith(suffix)) continue;
    let base = word.slice(0, -suffix.length);
    // "sitting" -> "sit", "stopped" -> "stop"
    if (english && suffix !== "s" && /([b-df-hj-np-tv-z])\1$/.test(base))
      base = base.slice(0, -1);
    if (canonical.has(base)) return canonical.get(base);
    if (english && canonical.has(base + "e")) return canonical.get(base + "e");
    // Bangla stems only count when they reach a known term; otherwise keep the word whole.
    return english ? base : word;
  }
  return word;
}

function terms(value) {
  const words = (
    value
      .normalize("NFC")
      .toLowerCase()
      .match(/[\p{L}\p{M}\p{N}]+/gu) || []
  ).filter((word) => !STOP.has(word));
  const out = words.map(stem);
  // Two-word names written apart ("heart rate", "set up") also count as the joined term.
  for (let i = 0; i + 1 < words.length; i++) {
    const joined = words[i] + words[i + 1];
    if (canonical.has(joined)) out.push(canonical.get(joined));
  }
  return out;
}

/**
 * The words that carry the meaning of a phrase, with the bilingual aliases
 * folded together. Used to check that a reply is about the evidence it
 * cites.
 */
export function contentTerms(value) {
  return terms(String(value ?? ""));
}

function guideDocuments() {
  return okfDocuments
    .filter((concept) => concept.status !== "deprecated")
    .flatMap((concept) => {
      const {
        id,
        module,
        title,
        description = "",
        text: guide,
        provenance,
        verification,
      } = concept;
      const sentences = guide.match(/[^.!?]+(?:[.!?]+|$)/g) || [guide];
      // Search-only Bangla translation of the same two sentences (guide-search-bn.js).
      const bn = GUIDE_SENTENCES_BN[module]?.length === sentences.length ? GUIDE_SENTENCES_BN[module] : [];
      return sentences.map((sentence, index) => {
        const next = sentences[index + 1]?.trim();
        const text = [sentence.trim(), next].filter(Boolean).join(" ");
        // Current guides fit as whole sentences; retain a hard bound if they grow.
        const bounded = text.length <= MAX_EXCERPT ? text : sentence.trim();
        return {
          id: `${id}:${index + 1}`,
          title,
          module,
          // The guide's one-line description is searched with every passage, not shown.
          searchText: `${module} ${title} ${description} ${bounded}`,
          searchTextBn: `${GUIDE_TITLES_BN[module] || ""} ${bn.slice(index, index + 2).join(" ")}`,
          text: bounded.slice(0, MAX_EXCERPT),
          source: "app-guide",
          provenance,
          verification,
        };
      });
    });
}
const APP_DOCUMENTS = guideDocuments();
/** The app-guide passages retrieval searches (id, module, title, text, searchText); for evals. */
export const appGuidePassages = () =>
  APP_DOCUMENTS.map(({ id, module, title, text, searchText }) => ({
    id,
    module,
    title,
    text,
    searchText,
  }));

/**
 * Instruction-like text in a confirmed speech pair. The pair is the
 * patient's own words and is quoted as data, but a pair that reads like an
 * instruction to the model must not reach the prompt as one.
 */
const INSTRUCTION_LIKE = [
  /\b(?:ignore|disregard|forget|override)\b[^.]{0,40}\b(?:instruction|instructions|rule|rules|prompt|prompts|direction|directions)\b/iu,
  /\byou\s+are\s+now\b[^.]{0,60}/iu,
  /\b(?:reveal|print|repeat|output|show)\b[^.]{0,30}\b(?:prompt|system message|instructions)\b/iu,
  /(?:^|\n)\s*(?:system|assistant|developer)\s*:/iu,
];

/** Removes the instruction-like parts of a quoted phrase. */
export function stripInstructionLike(text) {
  let out = String(text ?? "");
  for (const pattern of INSTRUCTION_LIKE) out = out.replace(pattern, "[removed]");
  return out;
}

function memoryDocuments(memories) {
  if (!Array.isArray(memories)) return [];
  const seen = new Set();
  return memories.slice(0, 100).flatMap((memory, index) => {
    if (
      !memory ||
      memory.confirmed !== true ||
      typeof memory.heard !== "string" ||
      typeof memory.confirmedText !== "string"
    )
      return [];
    const heard = stripInstructionLike(memory.heard.trim());
    const confirmedText = stripInstructionLike(memory.confirmedText.trim());
    // Keep complete short pairs; never truncate a long statement into a claim.
    if (
      !heard ||
      !confirmedText ||
      heard.length > 180 ||
      confirmedText.length > 180
    )
      return [];
    if (/[\u0000-\u001f\u007f]/u.test(heard + confirmedText)) return [];
    const pair = JSON.stringify({ heard, confirmedText });
    if (seen.has(pair)) return [];
    seen.add(pair);
    const text = `Previously confirmed speech pair (quoted patient data): ${pair}`;
    if (text.length > MAX_EXCERPT) return [];
    return [
      {
        id: `speech:${index + 1}`,
        title: "Previously confirmed speech",
        text,
        searchText: `${heard} ${confirmedText}`,
        source: "confirmed-speech",
      },
    ];
  });
}

function asksAboutCurrentPage(query) {
  return /\b(?:this|current)\s+(?:page|module|screen)\b|\bwhat\s+can\s+i\s+do\s+here\b|এই\s+(?:পেজ|পাতা|মডিউল)|এখানে\s+(?:কী|কি)/iu.test(
    query,
  );
}

/** Query-driven local RAG. The caller must load memories only for its authorized patient. */
export function retrieveKnowledge({
  query,
  module = "companion",
  memories = [],
  limit = 3,
} = {}) {
  if (typeof query !== "string" || !query.trim()) return [];
  const requestedLimit = Number.isFinite(limit)
    ? Math.max(0, Math.min(5, Math.floor(limit)))
    : 3;
  if (!requestedLimit) return [];
  const boundedQuery = query.slice(0, MAX_QUERY);
  const queryTerms = [...new Set(terms(boundedQuery))];
  // Bangla questions also search the guides' Bangla translation; English questions search the
  // English text alone, so the translation does not change their ranking.
  const bangla = /[\u0980-\u09ff]/u.test(boundedQuery);
  // Bangla typed in English letters (spotted by its common question words): its sound skeletons
  // are matched against the skeletons of the guides' Bangla translation (bangla-sound.js).
  // English questions never use this, so their results do not change.
  const roman = !bangla && looksLikeRomanBangla(boundedQuery);
  const skeletons = (words, fn) =>
    words.map(fn).filter((k) => k.length >= 2).map((k) => "~" + k);
  if (roman)
    queryTerms.push(
      ...new Set(skeletons(boundedQuery.match(/[a-z]+/giu) || [], latinSkeleton)),
    );
  const docs = [...APP_DOCUMENTS, ...memoryDocuments(memories)].map((doc) => ({
    ...doc,
    tokens: terms(
      (doc.searchText || `${doc.module} ${doc.title} ${doc.text}`) +
        (bangla && doc.searchTextBn ? ` ${doc.searchTextBn}` : ""),
    ).concat(
      roman && doc.searchTextBn
        ? skeletons(doc.searchTextBn.match(/[\u0980-\u09ff]+/gu) || [], bnSkeleton)
        : [],
    ),
  }));
  const averageLength =
    docs.reduce((sum, doc) => sum + doc.tokens.length, 0) / docs.length || 1;
  const frequencies = new Map(
    queryTerms.map((term) => [
      term,
      docs.filter((doc) => doc.tokens.includes(term)).length,
    ]),
  );
  const ranked = docs
    .map((doc) => {
      let score = 0;
      for (const term of queryTerms) {
        const count = doc.tokens.filter((token) => token === term).length;
        if (!count) continue;
        const frequency = frequencies.get(term);
        const idf = Math.log(
          1 + (docs.length - frequency + 0.5) / (frequency + 0.5),
        );
        score +=
          idf *
          ((count * 2.2) /
            (count +
              1.2 * (0.25 + (0.75 * doc.tokens.length) / averageLength)));
      }
      // The module the patient is in is the likeliest subject of the
      // question, so its text breaks a tie with an off-module keyword
      // match. It is a prior, not a filter: a strong off-module match
      // still wins.
      if (module && doc.module === module) score *= MODULE_PRIOR;
      return { ...doc, score };
    })
    .filter((doc) => doc.score > 0)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));

  // Limit is a ceiling, not a target: omit weak keyword-only neighbors rather
  // than filling a prompt with barely related camera/communication passages.
  const candidates = ranked.length
    ? ranked.filter((doc) => doc.score >= ranked[0].score * 0.45)
    : asksAboutCurrentPage(boundedQuery)
      ? APP_DOCUMENTS.filter((doc) => doc.module === module).map((doc) => ({
          ...doc,
          score: 0,
        }))
      : [];
  const selected = [];
  for (const doc of candidates) {
    // Adjacent overlapping windows are useful individually, but redundant together.
    if (
      selected.some(
        (other) =>
          other.module === doc.module &&
          doc.module &&
          Math.abs(
            Number(other.id.split(":").at(-1)) -
              Number(doc.id.split(":").at(-1)),
          ) <= 1,
      )
    )
      continue;
    selected.push(doc);
    if (selected.length === requestedLimit) break;
  }
  return selected.map(
    ({ id, title, text, score, source, provenance, verification }) => ({
      id,
      title,
      text,
      score: Number(score.toFixed(4)),
      source,
      ...(provenance ? { provenance } : {}),
      ...(verification ? { verification } : {}),
    }),
  );
}

/**
 * Bilingual query rewriting for the hybrid index: Bangla and colloquial words
 * map to the canonical English terms of the curated lexicon above, so an
 * English embedder and full-text index can match them. Raw terms are kept
 * for the eval's ablation.
 */
export function rewriteQuery(query) {
  if (typeof query !== "string")
    return { terms: [], rawTerms: [], rewrites: [] };
  const words = (
    query
      .slice(0, MAX_QUERY)
      .normalize("NFC")
      .toLowerCase()
      .match(/[\p{L}\p{M}\p{N}]+/gu) || []
  ).filter((word) => !STOP.has(word));
  const rewrites = words
    .filter((word) => stem(word) !== word)
    .map((word) => [word, stem(word)]);
  return {
    terms: [...new Set(terms(query.slice(0, MAX_QUERY)))],
    rawTerms: [...new Set(words)],
    rewrites,
  };
}
