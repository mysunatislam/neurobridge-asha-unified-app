// FaceSpeak abnormal stretch on healthy GENKI-4K faces: today's 2D lip shift (yaw-corrected) versus
// a shift measured in the face's own 3D frame, where turning or tilting the head moves nothing.
//   cd <folder with genki.jsonl>; VALIDATION_DATA=<data> node <repo>/scripts/validation/stretch-3d.mjs
// Non-smiling faces only (a stretch on a healthy, relaxed face is a false alarm). Thresholds for the new
// measure are chosen on even-numbered images and reported on odd-numbered ones. A simulated one-sided
// pull (mouth corners moved sideways or one corner lowered, in face widths, along the face's own axes)
// checks that a real pull is still caught at every head angle.
import { load, stretchActive } from "./eval-genki.mjs"; import { M } from "./lib/asha.mjs"; import { wilson, pct, ci } from "./lib/stats.mjs";
import { faceFrameMouth } from "../../public/engine/face-analysis.js";

const F = load().filter((s) => s.face && s.smile === 0);
const A = F.filter((s) => s.i % 2 === 0), B = F.filter((s) => s.i % 2 === 1);
const today = (s) => stretchActive(s, { yawComp: 0.35 });
const rate = (S, f) => { const k = S.filter(f).length; return `${pct(k / S.length)} [${ci(wilson(k, S.length))}] (${k}/${S.length})`; };
const px = (s) => s.lm.map((p) => ({ x: p.x * s.w, y: p.y * s.h, z: (p.z || 0) * s.w }));
F.forEach((s) => { s.m3 = faceFrameMouth(px(s)); });
const q = (a, p) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * b.length))]; };
console.log("3D lateral |shift| p50/p90/p95/p99 (even)", [0.5, 0.9, 0.95, 0.99].map((p) => q(A.map((s) => Math.abs(s.m3.lateral)), p).toFixed(4)).join(" "));
console.log("3D corner |tilt|  p50/p90/p95/p99 (even)", [0.5, 0.9, 0.95, 0.99].map((p) => q(A.map((s) => Math.abs(s.m3.corner)), p).toFixed(4)).join(" "));
console.log("2D lateral (yaw-corrected) p50/p90/p95/p99 (even)", [0.5, 0.9, 0.95, 0.99].map((p) => q(A.map((s) => Math.abs(s.lateral - 0.35 * Math.sin((s.f.yaw * Math.PI) / 180))), p).toFixed(4)).join(" "));
const new3d = (lat, cor) => (s) => Math.abs(s.f.yaw) < 20 && Math.abs(s.f.roll) < 12 && s.intensity < 0.4 && (Math.abs(s.m3.lateral) >= lat || Math.abs(s.m3.corner) >= cor);
console.log("\nHeld-out healthy non-smiling faces read as a one-sided stretch (odd images):");
console.log("today (2D, yaw-corrected, 0.035 / 0.04)".padEnd(44), rate(B, today));
for (const [lat, cor] of [[0.035, 0.04], [0.04, 0.045], [0.045, 0.05]]) console.log(`3D frame, ${lat} / ${cor}`.padEnd(44), rate(B, new3d(lat, cor)));
for (const [a, b] of [[0, 5], [5, 10], [10, 15], [15, 20]]) {
  const bin = B.filter((s) => Math.abs(s.f.yaw) >= a && Math.abs(s.f.yaw) < b);
  console.log(`  |yaw| ${a}-${b}°: today ${pct(bin.filter(today).length / bin.length)}, 3D ${pct(bin.filter(new3d(0.035, 0.04)).length / bin.length)} (n ${bin.length})`);
}
// Simulated pull: move both mouth corners (and the lip midline points) sideways by d face widths along the face's x axis.
const LIPS = [61, 291, 0, 17, 13, 14, 78, 308, 37, 267, 84, 314];
function pulled(s, d, kind) {
  const P = px(s), fr = faceFrameMouth(P, true).frame, fw = fr.fw;
  return P.map((p, i) => {
    if (kind === "side" && LIPS.includes(i)) return { x: p.x + fr.ex[0] * d * fw, y: p.y + fr.ex[1] * d * fw, z: p.z + fr.ex[2] * d * fw };
    if (kind === "droop" && i === 291) return { x: p.x + fr.ey[0] * d * fw, y: p.y + fr.ey[1] * d * fw, z: p.z + fr.ey[2] * d * fw };
    return p;
  });
}
console.log("\nSimulated one-sided pull caught (held-out faces, |yaw| < 20°):");
const Bg = B.filter((s) => Math.abs(s.f.yaw) < 20 && Math.abs(s.f.roll) < 12 && s.intensity < 0.4);
for (const [kind, d] of [["side", 0.05], ["side", 0.06], ["droop", 0.06], ["droop", 0.08]]) {
  const k3 = Bg.filter((s) => { const m = faceFrameMouth(pulled(s, d, kind)); return Math.abs(m.lateral) >= 0.035 || Math.abs(m.corner) >= 0.04; }).length;
  const k2 = Bg.filter((s) => { const P = pulled(s, d, kind).map((p) => ({ x: p.x / s.w, y: p.y / s.h, z: p.z / s.w }));
    const lat = M.lipDeviation(P, 0) - 0.35 * Math.sin((s.f.yaw * Math.PI) / 180), cor = M.lipAsymmetry(P, null);
    return Math.abs(lat) >= 0.035 || Math.abs(cor) >= 0.04; }).length;
  console.log(`  ${kind} ${d} face widths: today ${pct(k2 / Bg.length)}, 3D ${pct(k3 / Bg.length)}`);
}
