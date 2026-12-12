#!/usr/bin/env node
// Which embedding model reads Bangla questions about ASHA's guides? Scores multilingual sentence
// embeddings (run in Node with transformers.js, on-device, no API) against the in-app BM25 on all
// three question sets (original 34, held-out 30, fresh 20), at passage level like retrieval-eval.mjs.
//   TJS_MODULE=<path to @huggingface/transformers/dist/transformers.node.mjs> node scripts/retrieval-embed-eval.mjs [--models a,b] [--out file.json]
// Methods per model: "<model>" (cosine only) and "<model>+bm25" (reciprocal rank fusion with the
// in-app BM25, k=50). FAKE=1 uses a bag-of-words stand-in to test the script without a model.
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { appGuidePassages, retrieveKnowledge } from "../src/server/lib/retrieval.js";

const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const MODELS = {
  "multilingual-e5-small": { id: "Xenova/multilingual-e5-small", q: "query: ", p: "passage: " },
  "paraphrase-multilingual-MiniLM": { id: "Xenova/paraphrase-multilingual-MiniLM-L12-v2", q: "", p: "" },
  "gte-small (served today)": { id: "Supabase/gte-small", q: "", p: "" },
  "bge-m3": { id: "Xenova/bge-m3", q: "", p: "" },
};
const pick = (arg("--models", "multilingual-e5-small,paraphrase-multilingual-MiniLM,gte-small (served today)")).split(",");
const SETS = { original: "retrieval-cases.json", heldout: "retrieval-cases-heldout.json", fresh: "retrieval-cases-fresh.json" };
const sets = {};
for (const [k, f] of Object.entries(SETS)) sets[k] = JSON.parse(await readFile(new URL(`../okf/eval/${f}`, import.meta.url), "utf8")).cases;
const passages = appGuidePassages();
const conceptOf = (id) => String(id).replace(/:\d+$/, "");
const score = (ranked, expect) => { const r = ranked.slice(0, 5).findIndex((c) => expect.includes(c)); return { hit: ranked.slice(0, 3).some((c) => expect.includes(c)), rr: r >= 0 ? 1 / (r + 1) : 0 }; };
const cos = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);

async function embedder(key) {
  if (process.env.FAKE) { const vocab = new Map(); const vec = (t) => { const v = new Array(512).fill(0); for (const w of t.toLowerCase().match(/[\p{L}\p{M}]+/gu) || []) { if (!vocab.has(w)) vocab.set(w, vocab.size % 512); v[vocab.get(w)] += 1; } const n = Math.hypot(...v) || 1; return v.map((x) => x / n); }; return async (texts) => texts.map(vec); }
  const { pipeline, env } = await import(pathToFileURL(process.env.TJS_MODULE).href);
  if (process.env.TJS_CACHE) env.cacheDir = process.env.TJS_CACHE;
  const ex = await pipeline("feature-extraction", MODELS[key].id, { dtype: "q8" });
  return async (texts) => { const out = []; for (let i = 0; i < texts.length; i += 16) { const t = await ex(texts.slice(i, i + 16), { pooling: "mean", normalize: true }); out.push(...t.tolist()); } return out; };
}
const bm25Rank = (q) => retrieveKnowledge({ query: q, limit: 5 }).map((p) => p.id);
const rrf = (lists, k = 50) => { const s = new Map(); for (const l of lists) l.forEach((id, i) => s.set(id, (s.get(id) || 0) + 1 / (k + i + 1))); return [...s].sort((a, b) => b[1] - a[1]).map(([id]) => id); };
const dedupeConcepts = (ids) => ids.map(conceptOf);

const rows = [];
for (const [set, cases] of Object.entries(sets)) for (const c of cases) rows.push({ set, id: c.id, language: c.language, query: c.query, expect: c.expect, scores: { bm25: score(dedupeConcepts(bm25Rank(c.query)), c.expect) } });
const timing = {};
for (const key of pick) {
  const t0 = Date.now(), embed = await embedder(key), m = MODELS[key];
  const P = await embed(passages.map((p) => m.p + p.searchText));
  const Q = await embed(rows.map((r) => m.q + r.query));
  timing[key] = { ms: Date.now() - t0 };
  rows.forEach((r, i) => {
    const ranked = passages.map((p, j) => [p.id, cos(Q[i], P[j])]).sort((a, b) => b[1] - a[1]).map(([id]) => id);
    r.scores[key] = score(dedupeConcepts(ranked), r.expect);
    r.scores[`${key}+bm25`] = score(dedupeConcepts(rrf([ranked.slice(0, 20), bm25Rank(r.query)])), r.expect);
  });
  console.error(`${key} done in ${timing[key].ms} ms`);
}
const summary = {};
const methods = Object.keys(rows[0].scores);
for (const set of [...Object.keys(SETS), "all"]) for (const lang of ["all", "en", "bn"]) {
  const rs = rows.filter((r) => (set === "all" || r.set === set) && (lang === "all" || r.language === lang));
  if (!rs.length) continue;
  summary[`${set}/${lang}`] = Object.fromEntries(methods.map((m) => [m, { recallAt3: +(rs.filter((r) => r.scores[m].hit).length / rs.length).toFixed(3), mrr: +(rs.reduce((a, r) => a + r.scores[m].rr, 0) / rs.length).toFixed(3), n: rs.length }]));
}
const result = { ranAt: new Date().toISOString(), passages: passages.length, models: Object.fromEntries(pick.map((k) => [k, MODELS[k].id])), timing, summary, rows: rows.map(({ query, ...r }) => r) };
if (arg("--out")) await writeFile(arg("--out"), JSON.stringify(result, null, 1));
for (const [k, v] of Object.entries(summary)) console.log(k.padEnd(14), Object.entries(v).map(([m, s]) => `${m} ${s.recallAt3}`).join(" | "));
