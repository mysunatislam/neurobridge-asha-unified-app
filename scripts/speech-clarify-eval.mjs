#!/usr/bin/env node
// Scores Asha's speech clarification on scripts/speech-clarify-cases.mjs through the real
// orchestrator (same prompt, retrieval and JSON checks as the app).
//   ASHA_LLM_PROVIDER=ollama OLLAMA_SPEECH_MODEL=qwen2.5:1.5b node scripts/speech-clarify-eval.mjs [--out file.json]
// Works with any provider the app supports (ollama, maira, maira-local + their env keys).
// Reports: top-1 (candidate matches), top-3 (candidate or an alternative), kept-clear (already
// clear phrases left alone), valid JSON, and median time, per language.
import { writeFile } from "node:fs/promises";
import { createAshaOrchestrator } from "../src/server/lib/asha-orchestrator.js";
import { SPEECH_CASES } from "./speech-clarify-cases.mjs";

const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const out = arg("--out", null);
// Ollama alone needs no cloud packages, so load only its provider for an offline run.
const provider = String(process.env.ASHA_LLM_PROVIDER).toLowerCase() === "ollama"
  ? (await import("../src/server/lib/ollama-provider.js")).createOllamaProvider({ env: process.env })
  : (await import("../src/server/lib/llm-provider.js")).createLlmProvider();
const asha = createAshaOrchestrator({ provider });
const rows = [];
for (const c of SPEECH_CASES) {
  const t0 = Date.now();
  let r, error = null;
  try { r = await asha.run({ patientId: "eval", profile: {}, text: c.heard, language: c.language, mode: "interpret" }); }
  catch (e) { error = e?.code || e?.name || "error"; }
  const cand = String(r?.candidate ?? "").trim();
  const alts = (r?.alternatives ?? []).map(String);
  rows.push({ id: c.id, language: c.language, keep: !!c.keep, ms: Date.now() - t0, error, json: !error && !!r?.orchestration?.verified,
    top1: !error && c.target.test(cand), top3: !error && [cand, ...alts].some((s) => c.target.test(s)) });
  process.stderr.write(`${c.id} ${rows.at(-1).top1 ? "ok" : rows.at(-1).top3 ? "top3" : "miss"}\n`);
}
const rate = (l, k) => (l.length ? +(l.filter((x) => x[k]).length / l.length).toFixed(3) : null);
const med = (l) => { const s = l.map((x) => x.ms).sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? null; };
const group = (f) => { const l = rows.filter(f), unclear = l.filter((x) => !x.keep), clear = l.filter((x) => x.keep);
  return { cases: l.length, top1: rate(unclear, "top1"), top3: rate(unclear, "top3"), keptClear: rate(clear, "top1"), json: rate(l, "json"), medianMs: med(l) }; };
// Reference: changing nothing at all (the heard words as the answer). Scores above this are the model's doing.
const echo = (f) => { const l = SPEECH_CASES.filter(f), unclear = l.filter((c) => !c.keep);
  return { top1: unclear.length ? +(unclear.filter((c) => c.target.test(c.heard)).length / unclear.length).toFixed(3) : null }; };
const summary = { changeNothing: { all: echo(() => true), en: echo((c) => c.language === "en"), bn: echo((c) => c.language === "bn") }, provider: provider.kind ?? process.env.ASHA_LLM_PROVIDER ?? "maira", model: process.env.OLLAMA_SPEECH_MODEL ?? null, at: new Date().toISOString(),
  all: group(() => true), en: group((x) => x.language === "en"), bn: group((x) => x.language === "bn"), mixed: group((x) => x.language === "mixed"), rows };
if (out) await writeFile(out, JSON.stringify(summary, null, 1));
console.log(JSON.stringify((({ rows, ...s }) => s)(summary), null, 1));
