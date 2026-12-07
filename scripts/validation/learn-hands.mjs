// A learned pose reader for FingerSpeak, checked on hands it never saw.
//   cd <folder with hands.jsonl and rps.jsonl>; VALIDATION_DATA=<data> node <repo>/scripts/validation/learn-hands.mjs [--out weights.json]
// Softmax regression on the reader's own 83 hand-shape numbers (singleFeatures: joint positions in the
// hand's frame, finger bend angles, fingertip distances) plus the 5 finger-openness values. Trained on
// the HandsDataset training split only; HandsDataset test and the whole Google RPS sample are held out
// (RPS is a different source, so it also tests a new camera, people and setting).
// Combined reader: the rule names the pose when it is sure (99% precise), the model answers the
// hands the rule leaves as "Other hand pose", and abstains below a confidence chosen on training folds.
import fs from "node:fs";
import { samplesSubhi, samplesRps, score } from "./eval-hands.mjs"; import { fingers, toLm } from "./lib/asha.mjs"; import { pct, ci } from "./lib/stats.mjs";
const LABELS = ["Closed fingers", "Index extended", "Two fingers extended", "Three fingers extended", "Open palm"];
const feats = (lm) => { const raw = lm.flatMap((p) => [p.x, p.y, p.z || 0]); return [...fingers.singleFeatures(raw), ...fingers.fingerOpenness(lm).map((v) => v / 100)]; };
function train(X, Y, { epochs = 300, lr = 0.5, l2 = 1e-3 } = {}) {
  const n = X[0].length, K = LABELS.length, mean = Array(n).fill(0), sd = Array(n).fill(0);
  X.forEach((x) => x.forEach((v, i) => (mean[i] += v / X.length)));
  X.forEach((x) => x.forEach((v, i) => (sd[i] += (v - mean[i]) ** 2 / X.length)));
  const s = sd.map((v) => Math.max(1e-6, Math.sqrt(v))), Z = X.map((x) => x.map((v, i) => (v - mean[i]) / s[i]));
  const W = Array.from({ length: K }, () => Array(n + 1).fill(0));
  for (let ep = 0; ep < epochs; ep++) {
    const G = W.map((r) => r.map(() => 0));
    Z.forEach((z, k) => { const p = softmax(W.map((w) => w[n] + w.reduce((a, v, i) => (i < n ? a + v * z[i] : a), 0)));
      p.forEach((pk, c) => { const d = pk - (Y[k] === c ? 1 : 0); for (let i = 0; i < n; i++) G[c][i] += d * z[i]; G[c][n] += d; }); });
    W.forEach((w, c) => w.forEach((_, i) => (w[i] -= lr * (G[c][i] / Z.length + (i < n ? l2 * w[i] : 0)))));
  }
  return { mean, sd: s, W, labels: LABELS };
}
function softmax(a) { const m = Math.max(...a), e = a.map((v) => Math.exp(v - m)), t = e.reduce((x, y) => x + y, 0); return e.map((v) => v / t); }
const predict = (M, f) => { const n = M.mean.length, z = f.map((v, i) => (v - M.mean[i]) / M.sd[i]); return softmax(M.W.map((w) => w[n] + z.reduce((a, v, i) => a + v * w[i], 0))); };
const labelled = (samples) => samples.filter((s) => s.truth !== "none" && s.hands.length).map((s) => ({ f: feats(toLm(s.hands[0].lm)), y: LABELS.indexOf(s.truth), lm: toLm(s.hands[0].lm) }));
const trainSet = labelled(samplesSubhi("train"));
const combined = (M, minP) => (lm) => { const rule = (fingers.classifyPoseRule || fingers.classifyPose)(lm).name; if (LABELS.includes(rule)) return rule; const p = predict(M, feats(lm)), b = p.indexOf(Math.max(...p)); return p[b] >= minP ? LABELS[b] : "Other hand pose"; };
const modelOnly = (M, minP) => (lm) => { const p = predict(M, feats(lm)), b = p.indexOf(Math.max(...p)); return p[b] >= minP ? LABELS[b] : "Other hand pose"; };
// Pick the confidence on 5 training folds: the lowest that keeps wrong poses at or below the rule's own rate (about 1%).
const folds = 5, cands = [0.5, 0.6, 0.7, 0.8, 0.9, 0.95], foldStats = Object.fromEntries(cands.map((c) => [c, { right: 0, wrong: 0, n: 0 }]));
for (let f = 0; f < folds; f++) {
  const tr = trainSet.filter((_, i) => i % folds !== f), te = trainSet.filter((_, i) => i % folds === f);
  const M = train(tr.map((r) => r.f), tr.map((r) => r.y));
  for (const c of cands) for (const r of te) { const p = combined(M, c)(r.lm); const st = foldStats[c]; st.n++; if (p === LABELS[r.y]) st.right++; else if (LABELS.includes(p)) st.wrong++; }
}
const minP = cands.find((c) => foldStats[c].wrong / foldStats[c].n <= 0.012) ?? 0.95;
console.log("training folds (combined reader):", Object.entries(foldStats).map(([c, s]) => `p>=${c}: right ${pct(s.right / s.n)} wrong ${pct(s.wrong / s.n)}`).join("; "), "-> chosen", minP);
const M = train(trainSet.map((r) => r.f), trainSet.map((r) => r.y));
const rule = (lm) => (fingers.classifyPoseRule || fingers.classifyPose)(lm).name;
const report = {};
for (const [name, s] of [["HandsDataset test (held out)", samplesSubhi("test")], ["Google RPS sample (held out, other source)", samplesRps()]]) {
  report[name] = {};
  console.log(`\n### ${name}`);
  for (const [m, clf] of [["rule (today)", rule], ["model only", modelOnly(M, minP)], ["rule + model", combined(M, minP)]]) {
    const r = score(s, clf), detRight = r.accuracyAll * r.n / r.detected;
    report[name][m] = { n: r.n, handFound: r.detected, rightAll: +r.accuracyAll.toFixed(3), rightCI: r.accAllCI.map((v) => +v.toFixed(3)), rightOfFoundHands: +detRight.toFixed(3), wrong: +r.wrongRate.toFixed(3), wrongCI: r.wrongCI.map((v) => +v.toFixed(3)) };
    console.log(`${m.padEnd(14)} right ${pct(r.accuracyAll)} (${ci(r.accAllCI)}), of found hands ${pct(detRight)}; wrong pose ${pct(r.wrongRate)} (${ci(r.wrongCI)}); hand found ${r.detected}/${r.n}`);
  }
}
const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
if (arg("--out")) fs.writeFileSync(arg("--out"), JSON.stringify({ minP, labels: LABELS, mean: M.mean.map((v) => +v.toFixed(5)), sd: M.sd.map((v) => +v.toFixed(5) || 1), W: M.W.map((r) => r.map((v) => +v.toFixed(5))), report }, null, 0));
