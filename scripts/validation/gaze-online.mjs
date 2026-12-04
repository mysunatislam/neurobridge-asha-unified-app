// Can Asha's gaze calibration keep learning while it is used? (MPIIFaceGaze landmarks, run on the PC that holds them.)
//   node scripts/validation/gaze-online.mjs <workDir>
// Same calibration as gaze-headpose.mjs (9 targets x 8 photos, ridge on eye features + head pose and
// position). Then each person's remaining photos arrive in a random order, as if they were using the
// board. When a look picks the right tile on the board they were offered (halves for most), it counts
// as a confirmed pick and joins the calibration, with the point looked at as its label; wrong picks
// are left out, as the person would press Back. The last 30% of photos are only scored, never learned.
// Optimistic on one point: in use, Asha knows only the tile centre, not the exact point looked at.
import fs from "node:fs"; import path from "node:path";
import { gaze } from "./lib/asha.mjs"; import { wilson } from "./lib/stats.mjs";
const { extractGazeFeatures, calibrationTargets } = gaze;
const WORK = path.resolve(process.argv[2] || ".");
const meta = JSON.parse(fs.readFileSync(path.join(WORK, "gaze-meta.json"), "utf8"));
const recs = new Map(fs.readFileSync(path.join(WORK, "gaze.jsonl"), "utf8").trim().split("\n").map((l) => { const r = JSON.parse(l); return [r.id, r]; }));
const LAYOUT = { 9: [3, 3], 6: [3, 2], 2: [2, 1] };
const tile = (size, x, y) => { const [c, r] = LAYOUT[size]; return Math.min(c - 1, Math.floor(x * c)) + c * Math.min(r - 1, Math.floor(y * r)); };
function pose(mx) {
  if (!Array.isArray(mx) || mx.length !== 16) return null;
  const R = (i, j) => mx[j * 4 + i]; // column-major 4x4
  const fx = R(0, 2), fy = R(1, 2), fz = R(2, 2);
  return { yaw: Math.atan2(fx, fz), pitch: Math.atan2(-fy, Math.hypot(fx, fz)), tx: mx[12] / 10, ty: mx[13] / 10, tz: mx[14] / 10 };
}
const _UNUSED = {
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

const feat = (s) => [...s.base, s.p.yaw, s.p.pitch, s.p.tx, s.p.ty, s.p.tz];
let seed = 99; const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const RIDGE = 0.5, REFIT_EVERY = 10;
const out = { people: 0, board: {}, before: { e: [], t: { 9: [0, 0], 6: [0, 0], 2: [0, 0] } }, after: { e: [], t: { 9: [0, 0], 6: [0, 0], 2: [0, 0] } }, learned: 0, offered: 0 };
for (const [pid, rows] of Object.entries(P)) {
  const pool = rows.filter((s) => s.ok), used = new Set(), cal = [];
  for (const t of calibrationTargets(9)) for (const s of near(pool, t, 8, used)) used.add(s), cal.push(s);
  if (cal.length < 30) continue;
  out.people++;
  const stream = pool.filter((s) => !used.has(s)).map((s) => [rand(), s]).sort((a, b) => a[0] - b[0]).map(([, s]) => s);
  const cut = Math.floor(stream.length * 0.7), learn = stream.slice(0, cut), test = stream.slice(cut);
  const f0 = fit(cal.map(feat), cal.map((s) => [s.x, s.y]), RIDGE);
  // The board most of these people are offered: two halves.
  const size = 2; out.board[size] = (out.board[size] || 0) + 1;
  let f = f0; const grown = [...cal];
  learn.forEach((s, i) => {
    out.offered++;
    const [x, y] = f(feat(s));
    if (tile(size, x, y) === tile(size, s.x, s.y)) { grown.push(s); out.learned++; }
    if ((i + 1) % REFIT_EVERY === 0) f = fit(grown.map(feat), grown.map((g) => [g.x, g.y]), RIDGE);
  });
  f = fit(grown.map(feat), grown.map((g) => [g.x, g.y]), RIDGE);
  for (const [k, fn] of [["before", f0], ["after", f]]) for (const s of test) {
    const [x, y] = fn(feat(s)); out[k].e.push(Math.hypot(x - s.x, y - s.y));
    for (const sz of [9, 6, 2]) out[k].t[sz][tile(sz, x, y) === tile(sz, s.x, s.y) ? 0 : 1]++;
  }
}
const sum = (k) => ({ n: out[k].e.length, mean: +(out[k].e.reduce((a, b) => a + b, 0) / out[k].e.length).toFixed(3), tiles: Object.fromEntries(Object.entries(out[k].t).map(([sz, [r, w]]) => [sz, { right: +(r / (r + w)).toFixed(3), ci: wilson(r, r + w).map((v) => +v.toFixed(3)) }])) });
const result = { people: out.people, ridge: RIDGE, confirmedPicksLearned: out.learned, looksOffered: out.offered, before: sum("before"), after: sum("after") };
fs.writeFileSync(path.join(WORK, "summary-gaze-online.json"), JSON.stringify(result, null, 1));
console.log(JSON.stringify(result, null, 1));
