#!/usr/bin/env node
// Scores the live cloud assistant's speech clarification on scripts/speech-clarify-cases.mjs
// through the public guest endpoint, so no API key is needed on the machine running it.
//   node scripts/speech-cloud-eval.mjs [--url https://neurobridge-asha-live.vercel.app] [--gap 21] [--out file.json]
// Same scoring as speech-clarify-eval.mjs: top-1, top-3, kept-clear, valid JSON, median time.
// Pacing: the guest limit is 30 asks per 10 minutes per address, at least 1.5 s apart, so the
// default 21 s gap keeps 40 phrases under it (about 14 minutes). Only the test phrases are sent.
import { writeFile } from "node:fs/promises";
import { SPEECH_CASES } from "./speech-clarify-cases.mjs";

const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const base = arg("--url", "https://neurobridge-asha-live.vercel.app").replace(/\/$/, "");
const gapMs = Number(arg("--gap", "21")) * 1000;
const out = arg("--out", null);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ask(c) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`${base}/api/asha`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ guest: true, consent: true, text: c.heard, language: c.language, mode: "interpret" }),
    });
    if (res.status === 429 && attempt < 2) { await sleep(60_000); continue; }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { error: `http ${res.status}` };
    return { r: body };
  }
  return { error: "http 429" };
}

const rows = [];
for (const [i, c] of SPEECH_CASES.entries()) {
  if (i) await sleep(gapMs);
  const t0 = Date.now();
  let r, error = null;
  try { ({ r, error } = await ask(c)); } catch (e) { error = e?.name || "error"; }
  const cand = String(r?.candidate ?? "").trim();
  const alts = (r?.alternatives ?? []).map(String);
  rows.push({ id: c.id, language: c.language, keep: !!c.keep, ms: Date.now() - t0, error, model: r?.orchestration?.model ?? null,
    answeredBy: r?.answeredBy ?? null, json: !error && !!r?.orchestration?.verified,
    top1: !error && c.target.test(cand), top3: !error && [cand, ...alts].some((s) => c.target.test(s)) });
  const x = rows.at(-1);
  process.stderr.write(`${i + 1}/${SPEECH_CASES.length} ${c.id} ${x.error ?? (x.top1 ? "ok" : x.top3 ? "top3" : "miss")}\n`);
}
const rate = (l, k) => (l.length ? +(l.filter((x) => x[k]).length / l.length).toFixed(3) : null);
const med = (l) => { const s = l.map((x) => x.ms).sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? null; };
const group = (f) => { const l = rows.filter(f), unclear = l.filter((x) => !x.keep), clear = l.filter((x) => x.keep);
  return { cases: l.length, top1: rate(unclear, "top1"), top3: rate(unclear, "top3"), keptClear: rate(clear, "top1"), json: rate(l, "json"), errors: l.filter((x) => x.error).length, medianMs: med(l) }; };
const echo = (f) => { const l = SPEECH_CASES.filter(f), unclear = l.filter((c) => !c.keep);
  return { top1: unclear.length ? +(unclear.filter((c) => c.target.test(c.heard)).length / unclear.length).toFixed(3) : null }; };
const models = [...new Set(rows.map((x) => x.model).filter(Boolean))];
const summary = { endpoint: base, models, at: new Date().toISOString(),
  changeNothing: { all: echo(() => true), en: echo((c) => c.language === "en"), bn: echo((c) => c.language === "bn") },
  all: group(() => true), en: group((x) => x.language === "en"), bn: group((x) => x.language === "bn"), mixed: group((x) => x.language === "mixed"), rows };
if (out) await writeFile(out, JSON.stringify(summary, null, 1));
console.log(JSON.stringify((({ rows, ...s }) => s)(summary), null, 1));
