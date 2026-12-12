import { clips } from "./grid.mjs";
const m = await import("/home/user/neurobridge-asha-unified-app/src/features/move/detectors.js");
const CROSS = [["front_raises", "squat"], ["push_up", "squat"], ["squat", "wall_pushup"], ["front_raises", "wall_pushup"], ["squat", "arm_raise"], ["lunge", "arm_raise"], ["situp", "squat"], ["jumping_jacks", "squat"], ["exercising_arm", "arm_raise"], ["situp", "wall_pushup"]];
const frame = (c, p) => ({ timestamp: p[0], landmarks: p[1]?.map(([x, y, v, q]) => ({ x, y, visibility: v, presence: q })), personCount: p[1] ? 1 : 0, width: c.d.w, height: c.d.h });
for (const opts of [{ personalRange: false }, {}]) { let n = 0, a = 0, ad = 0, N = 0; for (const [cls, ex] of CROSS) for (const c of clips[cls]) { const d = m.createDetector(ex, opts); for (const p of c.d.frames) d.update(frame(c, p)); n += d.reps; a += d.reps > 0; ad += !!d.personal; N++; } console.log(JSON.stringify(opts), { clips: N, clipsWithFalse: a, falseReps: n, adapted: ad }); }
let adapt = 0, tot = 0; for (const [cls, ex] of [["squat", "squat"], ["push_up", "wall_pushup"], ["front_raises", "arm_raise"]]) for (const c of clips[cls]) { const d = m.createDetector(ex); for (const p of c.d.frames) d.update(frame(c, p)); adapt += !!d.personal; tot++; }
console.log("right-exercise clips where the range adapted", adapt, "of", tot);
