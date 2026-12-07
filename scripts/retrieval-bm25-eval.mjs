#!/usr/bin/env node
// In-app search (BM25 in src/server/lib/retrieval.js) on a question set, offline, no keys needed.
//   node scripts/retrieval-bm25-eval.mjs [okf/eval/retrieval-cases-*.json ...]
// recall@3: a question counts when any of the top 3 passages belongs to a guide it expects.
import { readFileSync } from "node:fs";
import { retrieveKnowledge } from "../src/server/lib/retrieval.js";
const files = process.argv.slice(2).length ? process.argv.slice(2) : ["okf/eval/retrieval-cases.json", "okf/eval/retrieval-cases-heldout.json", "okf/eval/retrieval-cases-fresh.json", "okf/eval/retrieval-cases-bn-unseen.json"];
const guide = (id) => String(id).replace(/:\d+$/, "");
for (const f of files) {
  const { cases } = JSON.parse(readFileSync(f, "utf8")), by = {};
  const miss = [];
  for (const c of cases) {
    const top = retrieveKnowledge({ query: c.query, limit: 3 }).map((r) => guide(r.id));
    const hit = top.some((g) => c.expect.includes(g));
    for (const k of ["all", c.language]) { by[k] ??= [0, 0]; by[k][0] += hit; by[k][1]++; }
    if (!hit) miss.push(`${c.id}: ${c.query} -> ${top.join(", ") || "nothing"}`);
  }
  console.log(f.split("/").pop(), Object.entries(by).map(([k, [h, n]]) => `${k} ${(h / n).toFixed(2)} (${h}/${n})`).join("  "));
  if (process.env.SHOW_MISSES) miss.forEach((m) => console.log("   miss", m));
}
