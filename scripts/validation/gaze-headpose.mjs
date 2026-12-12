// Can head pose make Asha's gaze calibration more accurate? (MPIIFaceGaze, run on the PC that holds it.)
//   node scripts/validation/gaze-headpose.mjs <workDir>
// workDir is the folder eyes-pc.mjs wrote (gaze-meta.json + gaze.jsonl). Only numbers are printed.
//
// Same protocol as eval-gaze.mjs (9 targets x 8 photos to calibrate, 3 check targets x 6 photos, the
// rest scored), with a small ridge regression that takes any feature set:
//   base      the app's features (extractGazeFeatures: 7 until 2026-12-13, 9 with the eyelids since), the reference
//   pose      + head yaw and pitch from MediaPipe's facial transformation matrix
//   pose+pos  + head position (x, y, distance) from the same matrix
//   pose×eye  + pose, position and eye-by-pose products (lets the eye mapping bend with the head)
// Ridge is picked per variant on even-numbered people and scored on odd ones, and the reverse.
// "avg3" averages each test photo's prediction with its 2 nearest test photos by true gaze point
// (within 3% of the screen): a rough stand-in for the app's 1.1 s dwell, which this photo set lacks.
import fs from "node:fs"; import path from "node:path";
import { gaze } from "./lib/asha.mjs"; import { wilson, quantile } from "./lib/stats.mjs";
const { extractGazeFeatures, calibrationTargets, CHECK_TARGETS } = gaze;
const WORK = path.resolve(process.argv[2] || ".");
const meta = JSON.parse(fs.readFileSync(path.join(WORK, "gaze-meta.json"), "utf8"));
const recs = new Map(fs.readFileSync(path.join(WORK, "gaze.jsonl"), "utf8").trim().split("\n").map((l) => { const r = JSON.parse(l); return [r.id, r]; }));
const BOARD = [{ size: 9, p90: 0.09, mean: 0.06 }, { size: 6, p90: 0.16, mean: 0.11 }, { size: 2, p90: 0.26, mean: 0.18 }];
const boardFor = (v) => BOARD.find((l) => v.p90 <= l.p90 && v.mean <= l.mean)?.size ?? 0;
const LAYOUT = { 9: [3, 3], 6: [3, 2], 2: [2, 1] };

function pose(mx) {
  if (!Array.isArray(mx) || mx.length !== 16) return null;
  const R = (i, j) => mx[j * 4 + i]; // column-major 4x4
  const fx = R(0, 2), fy = R(1, 2), fz = R(2, 2);
  return { yaw: Math.atan2(fx, fz), pitch: Math.atan2(-fy, Math.hypot(fx, fz)), tx: mx[12] / 10, ty: mx[13] / 10, tz: mx[14] / 10 };
}
const VARIANTS = {
  base: (b) => b,
  pose: (b, p) => [...b, p.yaw, p.pitch],
  "pose+pos": (b, p) => [...b, p.yaw, p.pitch, p.tx, p.ty, p.tz],
  "pose×eye": (b, p) => [...b, p.yaw, p.pitch, p.tx, p.ty, p.tz, b[0] * p.yaw, b[2] * p.yaw, b[1] * p.pitch, b[3] * p.pitch],
};
const P = {};
for (const [pid, rows] of Object.entries(meta)) P[pid] = rows.map((m) => {
  const r = recs.get(m.id); if (!r?.face) return { ...m, ok: false };
  const f = extractGazeFeatures(r.lm.map(([x, y, z]) => ({ x, y, z })), r.w, r.h), p = pose(r.mx);
  return f.valid && p ? { ...m, ok: true, base: f.values, p } : { ...m, ok: false };
});

function fit(X, Y, ridge) {
  const n = X[0].length, mean = Array(n).fill(0), sd = Array(n).fill(0);
  X.forEach((x) => x.forEach((v, i) => (mean[i] += v / X.length)));
  X.forEach((x) => x.forEach((v, i) => (sd[i] += (v - mean[i]) ** 2 / X.length)));
  const s = sd.map((v) => Math.max(1e-3, Math.sqrt(v)));
  const Z = X.map((x) => [1, ...x.map((v, i) => (v - mean[i]) / s[i])]), k = n + 1;
  const A = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => Z.reduce((a, z) => a + z[i] * z[j], 0) + (i === j && i ? ridge : 0)));
  const solve = (b) => { const M = A.map((r, i) => [...r, b[i]]); for (let c = 0; c < k; c++) { let p = c; for (let r = c + 1; r < k; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r; [M[c], M[p]] = [M[p], M[c]]; for (let r = 0; r < k; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let j = c; j <= k; j++) M[r][j] -= f * M[c][j]; } } return M.map((r, i) => r[k] / r[i]); };
  const wx = solve(Y.map((_, i) => Z.reduce((a, z, j) => a + z[i] * Y[j][0], 0))), wy = solve(Y.map((_, i) => Z.reduce((a, z, j) => a + z[i] * Y[j][1], 0)));
  return (x) => { const z = [1, ...x.map((v, i) => (v - mean[i]) / s[i])]; const d = (w) => w.reduce((a, v, i) => a + v * z[i], 0); return [Math.min(1, Math.max(0, d(wx))), Math.min(1, Math.max(0, d(wy)))]; };
}
const near = (pool, [tx, ty], k, used) => pool.filter((s) => !used.has(s)).map((s) => [Math.hypot(s.x - tx, s.y - ty), s]).sort((a, b) => a[0] - b[0]).slice(0, k).filter(([d]) => d < 0.2).map(([, s]) => s);
function simulate(rows, feat, ridge) {
  const pool = rows.filter((s) => s.ok), used = new Set(), cal = [], chk = [];
  for (const t of calibrationTargets(9)) for (const s of near(pool, t, 8, used)) used.add(s), cal.push(s);
  for (const t of CHECK_TARGETS) for (const s of near(pool, t, 6, used)) used.add(s), chk.push(s);
  if (cal.length < 30 || chk.length < 18) return null;
  const f = fit(cal.map((s) => feat(s.base, s.p)), cal.map((s) => [s.x, s.y]), ridge);
  const err = (s) => { const [x, y] = f(feat(s.base, s.p)); return Math.hypot(x - s.x, y - s.y); };
  const ce = chk.map(err).sort((a, b) => a - b);
  const board = boardFor({ mean: ce.reduce((a, b) => a + b, 0) / ce.length, p90: ce[Math.ceil(ce.length * 0.9) - 1] });
  const test = pool.filter((s) => !used.has(s)).map((s) => ({ s, p: f(feat(s.base, s.p)) }));
  const avg = test.map(({ s, p }) => { const nb = test.filter((o) => o.s !== s && Math.hypot(o.s.x - s.x, o.s.y - s.y) < 0.03).sort((a, b) => Math.hypot(a.s.x - s.x, a.s.y - s.y) - Math.hypot(b.s.x - s.x, b.s.y - s.y)).slice(0, 2);
    const all = [p, ...nb.map((o) => o.p)]; return { s, p: [all.reduce((a, q) => a + q[0], 0) / all.length, all.reduce((a, q) => a + q[1], 0) / all.length], n: all.length }; });
  return { board, single: test, avg3: avg.filter((a) => a.n === 3) };
}
function score(pids, feat, ridge) {
  const out = { boards: {}, single: { e: [], t: {} }, avg3: { e: [], t: {} } };
  for (const pid of pids) { const r = simulate(P[pid], feat, ridge); out.boards[pid] = r ? r.board : 0; if (!r) continue;
    for (const k of ["single", "avg3"]) for (const { s, p } of r[k]) { out[k].e.push(Math.hypot(p[0] - s.x, p[1] - s.y));
      for (const size of [9, 6, 2]) { const [c, rr] = LAYOUT[size], tile = (x, y) => Math.min(c - 1, Math.floor(x * c)) + c * Math.min(rr - 1, Math.floor(y * rr)); const T = (out[k].t[size] ??= [0, 0]); T[tile(p[0], p[1]) === tile(s.x, s.y) ? 0 : 1]++; } } }
  const sum = (k) => ({ n: out[k].e.length, mean: +(out[k].e.reduce((a, b) => a + b, 0) / out[k].e.length).toFixed(3), median: +quantile(out[k].e, 0.5).toFixed(3), p90: +quantile(out[k].e, 0.9).toFixed(3),
    tiles: Object.fromEntries(Object.entries(out[k].t).map(([sz, [r, w]]) => [sz, { right: +(r / (r + w)).toFixed(3), ci: wilson(r, r + w).map((v) => +v.toFixed(3)) }])) });
  const b = Object.values(out.boards); return { boards: { 9: b.filter((x) => x === 9).length, 6: b.filter((x) => x === 6).length, 2: b.filter((x) => x === 2).length, none: b.filter((x) => !x).length }, single: sum("single"), avg3: sum("avg3") };
}
const pids = Object.keys(P).sort(), even = pids.filter((_, i) => i % 2 === 0), odd = pids.filter((_, i) => i % 2 === 1);
const RIDGES = [0.05, 0.2, 0.5, 1, 2, 5];
const result = { people: pids.length, usable: Object.fromEntries(pids.map((p) => [p, P[p].filter((s) => s.ok).length])), variants: {} };
for (const [name, feat] of Object.entries(VARIANTS)) {
  const pick = (set) => RIDGES.map((r) => ({ r, m: score(set, feat, r).single.mean })).sort((a, b) => a.m - b.m)[0].r;
  const rE = pick(even), rO = pick(odd);
  result.variants[name] = { ridgePickedOnEven: rE, heldOutOdd: score(odd, feat, rE), ridgePickedOnOdd: rO, heldOutEven: score(even, feat, rO), allAtRidge0_05: score(pids, feat, 0.05) };
  console.error(name, "done");
}
fs.writeFileSync(path.join(WORK, "summary-gaze-headpose.json"), JSON.stringify(result, null, 1));
console.log(JSON.stringify(result, null, 1));
