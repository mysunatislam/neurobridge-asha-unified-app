// What Asha says when its AI can't be reached from this page: no account, no connection, or a server
// that is down. Nothing here is generated, and nothing claims that a message was sent to anyone.

const bangla = (text, language) => language === "bn" || /[\u0980-\u09ff]/u.test(text);

/**
 * The same shape as a reply from /api/asha. In "interpret" mode the words stay exactly as they were
 * heard, for the person to confirm or change; a guess is never made up on their behalf.
 * @param {string} text
 * @param {{ mode?: string, language?: string }} [options]
 */
export function offlineReply(text, { mode = "chat", language = "auto" } = {}) {
  const bn = bangla(text, language);
  const base = { answeredBy: "guide", language: bn ? "bn" : "en" };
  if (mode === "interpret")
    return {
      ...base,
      candidate: String(text).slice(0, 250),
      alternatives: [],
      question: bn
        ? "Asha-র AI-এর সঙ্গে এখন যোগাযোগ করা যাচ্ছে না, তাই আপনার কথা যেমন শোনা গেছে তেমনই রাখা হলো। আপনি কি এটাই বলেছেন?"
        : "Asha's AI could not be reached, so your words are kept as heard. Is this what you said?",
    };
  return {
    ...base,
    reply: bn
      ? "এখন আমার AI-এর সঙ্গে যোগাযোগ করতে পারছি না। এই পাতার শব্দ, মুখ, চোখ ও হাতের নিয়ন্ত্রণ এখনও কাজ করে। কিছু দরকার হলে প্রয়োজনের বোতাম চাপুন, অথবা কাছের কাউকে ডাকুন। একটু পরে আবার জিজ্ঞেস করুন।"
      : "I can't reach my AI right now. The word, face, eye and hand controls on this page still work. If you need something, use a need button or call someone near you. You can ask me again in a moment.",
  };
}

/** Faults that the person has to know about as they are; for anything else Asha still answers. */
export const mustBeTold = (status) => status === 401 || status === 403 || status === 429;
