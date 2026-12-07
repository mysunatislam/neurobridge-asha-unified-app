import test from "node:test";
import assert from "node:assert/strict";
import { createDetector, PERSONAL_RANGE } from "../src/features/move/detectors.js";

const DT = 50;
/** Front view: right arm raised `deg` from the body (hip-shoulder-elbow angle), left arm down. */
function armFrame(deg, t) {
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.95 }));
  const put = (side, a) => {
    const sx = side === "left" ? 0.6 : 0.4, dir = side === "left" ? 1 : -1;
    lm[side === "left" ? 11 : 12] = { x: sx, y: 0.3, visibility: 0.95 };
    lm[side === "left" ? 23 : 24] = { x: sx, y: 0.65, visibility: 0.95 };
    lm[side === "left" ? 13 : 14] = { x: sx + dir * 0.15 * Math.sin(a), y: 0.3 + 0.15 * Math.cos(a), visibility: 0.95 };
  };
  put("left", (8 * Math.PI) / 180);
  put("right", (deg * Math.PI) / 180);
  return { landmarks: lm, personCount: 1, timestamp: t, width: 1, height: 1 };
}
function raise(d, peak, t0 = 0) {
  const out = [];
  let t = t0;
  for (const [a, b, ms] of [[10, 10, 400], [10, peak, 800], [peak, peak, 400], [peak, 10, 800], [10, 10, 400]]) {
    const n = Math.round(ms / DT);
    for (let i = 0; i < n; i++) out.push(d.update(armFrame(a + ((b - a) * i) / Math.max(1, n - 1), t))), (t += DT);
  }
  return { out, t };
}

test("Personal range: after repeated short raises the target moves to the person's reach", () => {
  const d = createDetector("arm_raise");
  let t = 0, said = [];
  for (let i = 0; i < PERSONAL_RANGE.after; i++) {
    const r = raise(d, 55, t);
    t = r.t;
    said.push(...r.out.filter((x) => x.adapted));
  }
  assert.equal(d.reps, 0, "short raises are not counted before the range is learned");
  assert.equal(said.length, 1, "the change is announced once");
  assert.ok(d.personal && d.personal.target < 60 && d.personal.target >= 50, JSON.stringify(d.personal));
  const r = raise(d, 55, t);
  assert.equal(d.reps, 1, "the same raise now counts");
  assert.equal(r.out.at(-1).personalRange.target, d.personal.target);
});

test("Personal range never goes below half of the demo range, and ignores tiny movements", () => {
  const low = createDetector("arm_raise");
  let t = 0;
  for (let i = 0; i < 4; i++) t = raise(low, 50, t).t;
  assert.equal(low.personal.target, 50, "floor: start 40 + half of the 20 degree demo range");
  const tiny = createDetector("arm_raise");
  t = 0;
  for (let i = 0; i < 4; i++) t = raise(tiny, 46, t).t;
  assert.equal(tiny.personal, null);
  assert.equal(tiny.reps, 0);
});

test("Personal range is off for a clinician's own limits and when turned off", () => {
  for (const opts of [{ limits: { start: 40, target: 60, return: 45 } }, { personalRange: false }]) {
    const d = createDetector("arm_raise", opts);
    let t = 0;
    for (let i = 0; i < 4; i++) t = raise(d, 55, t).t;
    assert.equal(d.personal, null, JSON.stringify(opts));
    assert.equal(d.reps, 0);
  }
});

test("Full raises still count straight away and never change the target", () => {
  const d = createDetector("arm_raise");
  let t = 0;
  for (let i = 0; i < 3; i++) t = raise(d, 90, t).t;
  assert.equal(d.reps, 3);
  assert.equal(d.personal, null);
});
