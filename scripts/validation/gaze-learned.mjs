// Does a learned cross-person gaze model beat Asha's per-person calibration? (MPIIFaceGaze, run on the PC that holds it.)
//   node scripts/validation/gaze-learned.mjs <workDir>
// workDir is the folder eyes-pc.mjs wrote (gaze-meta.json + gaze.jsonl). Only numbers are printed.
//
// The model is a small neural network (2 hidden layers of 32) in plain JavaScript, so it can run in the
// browser: input is 89 numbers from MediaPipe's face landmarks (both eyes' outlines and irises in each
// eye's own frame, plus head yaw, pitch and position), output is the gaze point on screen.
// Leave one person out: for each person it is trained on the other people only, then scored on that
// person with the same protocol as gaze-headpose.mjs (9 targets x 8 photos to calibrate, 3 check
// targets x 6 photos, the rest scored). Settings were fixed before the first run and not tuned.
//   reference   ridge on the app's 7 features + head pose and position (best of gaze-headpose.mjs)
//   learned     the network alone, no calibration
//   learned+cal the network, then the person's calibration photos fit a small correction on its output
//   learned+cal+pose  the same correction, with head pose and position added
import fs from "node:fs"; import path from "node:path";
import { gaze } from "./lib/asha.mjs"; import { wilson, quantile } from "./lib/stats.mjs";
const { extractGazeFeatures, calibrationTargets, CHECK_TARGETS } = gaze;
const WORK = path.resolve(process.argv[2] || ".");
const meta = JSON.parse(fs.readFileSync(path.join(WORK, "gaze-meta.json"), "utf8"));
const recs = new Map(fs.readFileSync(path.join(WORK, "gaze.jsonl"), "utf8").trim().split("\n").map((l) => { const r = JSON.parse(l); return [r.id, r]; }));
const BOARD = [{ size: 9, p90: 0.09, mean: 0.06 }, { size: 6, p90: 0.16, mean: 0.11 }, { size: 2, p90: 0.26, mean: 0.18 }];
const boardFor = (v) => BOARD.find((l) => v.p90 <= l.p90 && v.mean <= l.mean)?.size ?? 0;
const LAYOUT = { 9: [3, 3], 6: [3, 2], 2: [2, 1] };
const SETTINGS = { hidden: 32, epochs: 60, lr: 0.003, batch: 32, decay: 1e-4, seed: 7, ridges: [0.05, 0.2, 0.5, 1, 2, 5] };

function pose(mx) {
  if (!Array.isArray(mx) || mx.length !== 16) return null;
  const R = (i, j) => mx[j * 4 + i];
  const fx = R(0, 2), fy = R(1, 2), fz = R(2, 2);
  return { yaw: Math.atan2(fx, fz), pitch: Math.atan2(-fy, Math.hypot(fx, fz)), tx: mx[12] / 10, ty: mx[13] / 10, tz: mx[14] / 10 };
}
// MediaPipe eye outlines (16 points each) and irises (5 points each).
const EYES = [
  { corners: [33, 133], pts: [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246, 468, 469, 470, 471, 472] },
  { corners: [362, 263], pts: [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466, 473, 474, 475, 476, 477] },
];
function eyeFeatures(lm, w, h) {
  if (!Array.isArray(lm) || lm.length < 478) return null;
  const out = [];
  for (const eye of EYES) {
    const [a, b] = eye.corners.map((k) => [lm[k][0] * w, lm[k][1] * h]);
    const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2, dx = b[0] - a[0], dy = b[1] - a[1], s = Math.hypot(dx, dy);
    if (s < 1e-3) return null;
    const c = dx / s, sn = dy / s;
    for (const k of eye.pts) { const x = lm[k][0] * w - cx, y = lm[k][1] * h - cy; out.push((x * c + y * sn) / s, (-x * sn + y * c) / s); }
  }
  return out;
}
const P = {};
for (const [pid, rows] of Object.entries(meta)) P[pid] = rows.map((m) => {
  const r = recs.get(m.id); if (!r?.face) return { ...m, ok: false };
  const f = extractGazeFeatures(r.lm.map(([x, y, z]) => ({ x, y, z })), r.w, r.h), p = pose(r.mx), e = eyeFeatures(r.lm, r.w, r.h);
  return f.valid && p && e ? { ...m, ok: true, base: f.values, p, eye: [...e, p.yaw, p.pitch, p.tx, p.ty, p.tz] } : { ...m, ok: false };
});
recs.clear();

// --- small network, plain JS ---
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function trainNet(X, Y) {
  const n = X[0].length, H = SETTINGS.hidden, rand = rng(SETTINGS.seed);
  const mean = Array(n).fill(0), sd = Array(n).fill(0);
  X.forEach((x) => x.forEach((v, i) => (mean[i] += v / X.length)));
  X.forEach((x) => x.forEach((v, i) => (sd[i] += (v - mean[i]) ** 2 / X.length)));
  const s = sd.map((v) => Math.max(1e-6, Math.sqrt(v)));
  const Z = X.map((x) => x.map((v, i) => (v - mean[i]) / s[i]));
  const init = (r, c) => Array.from({ length: r }, () => Array.from({ length: c }, () => (rand() * 2 - 1) * Math.sqrt(6 / (r + c))));
  const L = [{ W: init(H, n), b: Array(H).fill(0) }, { W: init(H, H), b: Array(H).fill(0) }, { W: init(2, H), b: [0.5, 0.5] }];
  const m = L.map((l) => ({ W: l.W.map((r) => r.map(() => 0)), b: l.b.map(() => 0) })), v = L.map((l) => ({ W: l.W.map((r) => r.map(() => 0)), b: l.b.map(() => 0) }));
  const fwd = (z) => { const a1 = L[0].W.map((r, i) => Math.tanh(r.reduce((t, w, j) => t + w * z[j], L[0].b[i])));
    const a2 = L[1].W.map((r, i) => Math.tanh(r.reduce((t, w, j) => t + w * a1[j], L[1].b[i])));
    return [a1, a2, L[2].W.map((r, i) => r.reduce((t, w, j) => t + w * a2[j], L[2].b[i]))]; };
  let step = 0; const idx = Z.map((_, i) => i);
  for (let ep = 0; ep < SETTINGS.epochs; ep++) {
    for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
    for (let b0 = 0; b0 < idx.length; b0 += SETTINGS.batch) {
      const g = L.map((l) => ({ W: l.W.map((r) => r.map(() => 0)), b: l.b.map(() => 0) })), B = idx.slice(b0, b0 + SETTINGS.batch);
      for (const k of B) { const z = Z[k], [a1, a2, o] = fwd(z), d3 = o.map((y, i) => (y - Y[k][i]) / B.length);
        const d2 = a2.map((a, j) => (1 - a * a) * d3.reduce((t, d, i) => t + d * L[2].W[i][j], 0));
        const d1 = a1.map((a, j) => (1 - a * a) * d2.reduce((t, d, i) => t + d * L[1].W[i][j], 0));
        [[d1, z], [d2, a1], [d3, a2]].forEach(([d, inp], li) => d.forEach((dv, i) => { g[li].b[i] += dv; inp.forEach((x, j) => (g[li].W[i][j] += dv * x)); })); }
      step++; const lr = SETTINGS.lr * Math.sqrt(1 - 0.999 ** step) / (1 - 0.9 ** step);
      L.forEach((l, li) => { const upd = (P0, G, M0, V0, decay) => P0.forEach((_, i) => { const gr = G[i] + decay * P0[i]; M0[i] = 0.9 * M0[i] + 0.1 * gr; V0[i] = 0.999 * V0[i] + 0.001 * gr * gr; P0[i] -= (lr * M0[i]) / (Math.sqrt(V0[i]) + 1e-8); });
        l.W.forEach((r, i) => upd(r, g[li].W[i], m[li].W[i], v[li].W[i], SETTINGS.decay)); upd(l.b, g[li].b, m[li].b, v[li].b, 0); });
    }
  }
  return (x) => { const o = fwd(x.map((val, i) => (val - mean[i]) / s[i]))[2]; return [Math.min(1, Math.max(0, o[0])), Math.min(1, Math.max(0, o[1]))]; };
}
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

// --- protocol (same as gaze-headpose.mjs) ---
const near = (pool, [tx, ty], k, used) => pool.filter((s) => !used.has(s)).map((s) => [Math.hypot(s.x - tx, s.y - ty), s]).sort((a, b) => a[0] - b[0]).slice(0, k).filter(([d]) => d < 0.2).map(([, s]) => s);
function split(rows) {
  const pool = rows.filter((s) => s.ok), used = new Set(), cal = [], chk = [];
  for (const t of calibrationTargets(9)) for (const s of near(pool, t, 8, used)) used.add(s), cal.push(s);
  for (const t of CHECK_TARGETS) for (const s of near(pool, t, 6, used)) used.add(s), chk.push(s);
  return cal.length < 30 || chk.length < 18 ? null : { cal, chk, test: pool.filter((s) => !used.has(s)) };
}
const VARIANTS = {
  reference: { feat: (s) => [...s.base, s.p.yaw, s.p.pitch, s.p.tx, s.p.ty, s.p.tz], cal: true },
  learned: { cal: false },
  "learned+cal": { feat: (s) => s.net, cal: true },
  "learned+cal+pose": { feat: (s) => [...s.net, s.p.yaw, s.p.pitch, s.p.tx, s.p.ty, s.p.tz], cal: true },
};
function simulate(sp, v, ridge) {
  const f = v.cal ? fit(sp.cal.map(v.feat), sp.cal.map((s) => [s.x, s.y]), ridge) : null;
  const pred = (s) => (f ? f(v.feat(s)) : s.net);
  const ce = sp.chk.map((s) => { const [x, y] = pred(s); return Math.hypot(x - s.x, y - s.y); }).sort((a, b) => a - b);
  const board = boardFor({ mean: ce.reduce((a, b) => a + b, 0) / ce.length, p90: ce[Math.ceil(ce.length * 0.9) - 1] });
  const test = sp.test.map((s) => ({ s, p: pred(s) }));
  const avg = test.map(({ s, p }) => { const nb = test.filter((o) => o.s !== s && Math.hypot(o.s.x - s.x, o.s.y - s.y) < 0.03).sort((a, b) => Math.hypot(a.s.x - s.x, a.s.y - s.y) - Math.hypot(b.s.x - s.x, b.s.y - s.y)).slice(0, 2);
    const all = [p, ...nb.map((o) => o.p)]; return { s, p: [all.reduce((a, q) => a + q[0], 0) / all.length, all.reduce((a, q) => a + q[1], 0) / all.length], n: all.length }; });
  return { board, single: test, avg3: avg.filter((a) => a.n === 3) };
}
function score(pids, v, ridge) {
  const out = { boards: {}, single: { e: [], t: {} }, avg3: { e: [], t: {} } };
  for (const pid of pids) { const sp = SPLITS[pid]; out.boards[pid] = 0; if (!sp) continue; const r = simulate(sp, v, ridge); out.boards[pid] = r.board;
    for (const k of ["single", "avg3"]) for (const { s, p } of r[k]) { out[k].e.push(Math.hypot(p[0] - s.x, p[1] - s.y));
      for (const size of [9, 6, 2]) { const [c, rr] = LAYOUT[size], tile = (x, y) => Math.min(c - 1, Math.floor(x * c)) + c * Math.min(rr - 1, Math.floor(y * rr)); const T = (out[k].t[size] ??= [0, 0]); T[tile(p[0], p[1]) === tile(s.x, s.y) ? 0 : 1]++; } } }
  const sum = (k) => ({ n: out[k].e.length, mean: +(out[k].e.reduce((a, b) => a + b, 0) / out[k].e.length).toFixed(3), median: +quantile(out[k].e, 0.5).toFixed(3), p90: +quantile(out[k].e, 0.9).toFixed(3),
    tiles: Object.fromEntries(Object.entries(out[k].t).map(([sz, [r, w]]) => [sz, { right: +(r / (r + w)).toFixed(3), ci: wilson(r, r + w).map((x) => +x.toFixed(3)) }])) });
  const b = Object.values(out.boards); return { boards: { 9: b.filter((x) => x === 9).length, 6: b.filter((x) => x === 6).length, 2: b.filter((x) => x === 2).length, none: b.filter((x) => !x).length }, single: sum("single"), avg3: sum("avg3") };
}

const pids = Object.keys(P).sort(), SPLITS = {};
const t0 = Date.now();
for (const pid of pids) {
  const train = pids.filter((q) => q !== pid).flatMap((q) => P[q].filter((s) => s.ok));
  const net = trainNet(train.map((s) => s.eye), train.map((s) => [s.x, s.y]));
  for (const s of P[pid]) if (s.ok) s.net = net(s.eye);
  SPLITS[pid] = split(P[pid]);
  console.error(`${pid} trained on ${train.length} photos (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
}
const even = pids.filter((_, i) => i % 2 === 0), odd = pids.filter((_, i) => i % 2 === 1);
const result = { people: pids.length, settings: SETTINGS, usable: Object.fromEntries(pids.map((p) => [p, P[p].filter((s) => s.ok).length])), variants: {} };
for (const [name, v] of Object.entries(VARIANTS)) {
  if (!v.cal) { result.variants[name] = { heldOutOdd: score(odd, v), heldOutEven: score(even, v), all: score(pids, v) }; continue; }
  const pick = (set) => SETTINGS.ridges.map((r) => ({ r, m: score(set, v, r).single.mean })).sort((a, b) => a.m - b.m)[0].r;
  const rE = pick(even), rO = pick(odd);
  result.variants[name] = { ridgePickedOnEven: rE, heldOutOdd: score(odd, v, rE), ridgePickedOnOdd: rO, heldOutEven: score(even, v, rO), allAtRidge0_5: score(pids, v, 0.5) };
}
fs.writeFileSync(path.join(WORK, "summary-gaze-learned.json"), JSON.stringify(result, null, 1));
const line = (n, r) => `${n.padEnd(18)} mean ${r.single.mean}  9-tile ${r.single.tiles[9]?.right}  6-tile ${r.single.tiles[6]?.right}  halves ${r.single.tiles[2]?.right}  avg3 ${r.avg3.mean}/${r.avg3.tiles[9]?.right}  boards ${JSON.stringify(r.boards)}`;
for (const [n, v] of Object.entries(result.variants)) { console.log(line(`${n} odd`, v.heldOutOdd)); console.log(line(`${n} even`, v.heldOutEven)); }
