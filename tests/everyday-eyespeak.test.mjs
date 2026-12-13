import test from "node:test";
import assert from "node:assert/strict";
import {
  CHECK_TARGETS,
  DwellSelector,
  EyeRange,
  MAX_DRIFT,
  calibrationFrameIsOutlier,
  calibrationTargets,
  extractGazeFeatures,
  fitGazeModel,
  measureDrift,
  predictGaze,
  validateGazeModel,
} from "../public/app/everyday/gaze-engine.js";

function features(x, y) {
  return [
    (x - 0.5) * 0.4,
    (y - 0.5) * 0.3,
    (x - 0.5) * 0.38,
    (y - 0.5) * 0.32,
    0,
    0.3,
    0,
    0.28 + (0.5 - y) * 0.05,
    0.29 + (0.5 - y) * 0.05,
  ];
}
function samples(targets) {
  return targets.flatMap(([x, y]) =>
    Array.from({ length: 10 }, (_, index) => ({
      x,
      y,
      features: features(x + (index % 2 ? 0.001 : -0.001), y),
    })),
  );
}

test("EyeSpeak fits personalized screen coordinates and requires a separate target check", () => {
  const model = fitGazeModel(samples(calibrationTargets(9)));
  assert.equal(predictGaze(model, features(0.4, 0.6)).valid, false);
  model.validation = validateGazeModel(model, samples(CHECK_TARGETS));
  assert.equal(model.validation.passed, true);
  const prediction = predictGaze(model, features(0.4, 0.6));
  assert.equal(prediction.valid, true);
  assert.ok(Math.abs(prediction.x - 0.4) < 0.01);
  assert.ok(Math.abs(prediction.y - 0.6) < 0.01);
});

test("a look just past the screen edge is held on the edge, not lost", () => {
  // Webcam gaze is noisy, so a look at an edge tile lands past the edge about as often as
  // inside it. Those points used to be invalid, and the pointer vanished at the sides and top.
  const model = fitGazeModel(samples(calibrationTargets(9)));
  model.validation = validateGazeModel(model, samples(CHECK_TARGETS));
  const right = predictGaze(model, features(1.08, 0.5));
  assert.equal(right.valid, true);
  assert.equal(right.x, 1);
  assert.ok(Math.abs(right.y - 0.5) < 0.01);
  assert.equal(right.atEdge, true);
  const top = predictGaze(model, features(0.3, -0.1));
  assert.equal(top.valid, true);
  assert.equal(top.y, 0);
  assert.equal(top.atEdge, true);
  const inside = predictGaze(model, features(0.97, 0.03));
  assert.equal(inside.valid, true);
  assert.equal(inside.atEdge, false);
  // Far past the edge is a look away from the screen, not at its edge.
  assert.equal(predictGaze(model, features(0.5, 1.3)).valid, false);
  // Callers can still ask for the strict screen.
  assert.equal(predictGaze(model, features(1.08, 0.5), { edgeMargin: 0 }).valid, false);
});

test("EyeSpeak refuses stationary, incomplete, nonfinite and poorly validated calibration", () => {
  const training = samples(calibrationTargets(5));
  assert.throws(
    () =>
      fitGazeModel(
        training.map((sample) => ({ ...sample, features: features(0.5, 0.5) })),
      ),
    /did not vary/,
  );
  assert.throws(() => fitGazeModel(training.slice(0, 20)), /five targets/);
  assert.throws(() =>
    fitGazeModel([{ ...training[0], features: [NaN, 0, 0, 0, 0, 0, 0] }]),
  );
  const model = fitGazeModel(training);
  const wrong = samples(CHECK_TARGETS).map((sample) => ({
    ...sample,
    features: features(1 - sample.x, 1 - sample.y),
  }));
  model.validation = validateGazeModel(model, wrong);
  assert.equal(model.validation.passed, false);
  assert.equal(predictGaze(model, features(0.5, 0.5)).valid, false);
  assert.equal(
    predictGaze(model, [0, 0, 0, 0, 2, 0.3, 0], { requireValidation: false })
      .valid,
    false,
  );
  assert.equal(
    predictGaze({ version: model.version }, features(0.5, 0.5)).valid,
    false,
  );
});

test("EyeSpeak rejects missing irises and closed or geometrically invalid eyes", () => {
  assert.equal(
    extractGazeFeatures(new Array(468).fill({ x: 0.5, y: 0.5 })).valid,
    false,
  );
  const landmarks = new Array(478).fill(null).map(() => ({ x: 0.5, y: 0.5 }));
  Object.assign(landmarks, {
    33: { x: 0.3, y: 0.4 },
    133: { x: 0.4, y: 0.4 },
    468: { x: 0.35, y: 0.4 },
    362: { x: 0.6, y: 0.4 },
    263: { x: 0.7, y: 0.4 },
    473: { x: 0.65, y: 0.4 },
    159: { x: 0.35, y: 0.38 },
    145: { x: 0.35, y: 0.42 },
    386: { x: 0.65, y: 0.38 },
    374: { x: 0.65, y: 0.42 },
    1: { x: 0.5, y: 0.5 },
  });
  assert.equal(extractGazeFeatures(landmarks).valid, true);
  landmarks[145] = landmarks[159];
  assert.equal(extractGazeFeatures(landmarks).valid, false);
  landmarks[33] = { x: NaN, y: 0.4 };
  assert.equal(extractGazeFeatures(landmarks).valid, false);
});

test("EyeSpeak supports five, nine and sixteen targets with full screen coverage", () => {
  for (const count of [5, 9, 16]) {
    const points = calibrationTargets(count);
    assert.equal(points.length, count);
    assert.equal(new Set(points.map(String)).size, count);
    // The outer dots reach the screen's edges, so each person's own edge is measured, not extrapolated.
    for (const axis of [0, 1]) {
      const values = points.map((point) => point[axis]);
      assert.ok(Math.min(...values) <= 0.05 && Math.min(...values) > 0, `count ${count}: near edge`);
      assert.ok(Math.max(...values) >= 0.95 && Math.max(...values) < 1, `count ${count}: far edge`);
    }
  }
  assert.throws(() => calibrationTargets(7));
});

test("Dwell selects once, requires a real release, and cannot count across tracking gaps", () => {
  const dwell = new DwellSelector({ dwellMs: 800 });
  const results = [];
  for (let t = 0; t <= 2000; t += 100) results.push(dwell.update("water", t));
  assert.deepEqual(results.filter(Boolean), ["water"]);
  // Unseen movement during a tracking loss cannot release the selected target.
  dwell.update(null, 2100, false);
  for (let t = 2200; t <= 3200; t += 100)
    assert.equal(dwell.update("water", t), null);
  for (let t = 3300; t <= 3800; t += 100) dwell.update(null, t);
  for (let t = 3900; t <= 4600; t += 100)
    assert.equal(dwell.update("water", t), null);
  assert.equal(dwell.update("water", 4700), "water");
  dwell.reset();
  dwell.update("yes", 0);
  dwell.update("yes", 100);
  dwell.update("yes", 1200); // gap resets progress
  assert.equal(dwell.update("yes", 1300), null);
  assert.equal(dwell.progress, 0);
  assert.equal(dwell.update("yes", 1250), null); // out-of-order time
});

test("EyeSpeak ignores the tile under a still gaze when the layout changes", () => {
  const dwell = new DwellSelector({ dwellMs: 800 });
  dwell.hold("confirm-no");
  for (let t = 0; t <= 2000; t += 100) assert.equal(dwell.update("confirm-no", t), null);
  assert.equal(dwell.progress, 0);
  // Looking away for the release time and back makes it selectable again.
  for (let t = 2100; t <= 2600; t += 100) dwell.update("confirm-yes", t);
  let chosen = null;
  for (let t = 2700; t <= 4000 && !chosen; t += 100) chosen = dwell.update("confirm-no", t);
  assert.equal(chosen, "confirm-no");
  dwell.hold(null);
  for (let t = 4100; t <= 5000 && chosen === "confirm-no"; t += 100) chosen = dwell.update("confirm-yes", t) ?? chosen;
  assert.equal(chosen, "confirm-yes");
});

// ---------------------------------------------------------------- Wave 4
test("a prediction says how well it fits the calibration", () => {
  const model = fitGazeModel(samples(calibrationTargets(9)));
  model.validation = validateGazeModel(model, samples(CHECK_TARGETS));
  const good = predictGaze(model, features(0.5, 0.5));
  assert.equal(good.valid, true);
  assert.ok(good.confidence > 0.5, `a clean look scored ${good.confidence}`);
  // One eye's iris estimate is wrong: the observation no longer fits the
  // calibration, and the prediction moves away from where the person looks.
  const wrong = features(0.5, 0.5).map((value, index) =>
    index === 0 ? value + 0.2 : value,
  );
  const bad = predictGaze(model, wrong);
  assert.ok(
    bad.confidence < 0.5,
    `a mis-tracked frame scored ${bad.confidence}`,
  );
  assert.ok(Math.abs(bad.x - good.x) > 0.05, "the wrong frame moves the prediction");
});

test("the confidence never changes whether a prediction is valid", () => {
  const model = fitGazeModel(samples(calibrationTargets(9)));
  assert.equal(predictGaze(model, features(0.4, 0.6)).valid, false);
  model.validation = validateGazeModel(model, samples(CHECK_TARGETS));
  const prediction = predictGaze(model, features(0.4, 0.6));
  assert.equal(prediction.valid, true);
  assert.equal(typeof prediction.confidence, "number");
  assert.equal(typeof prediction.error, "number");
});

test("a captured frame far from the rest of its target is not a frame of that target", () => {
  // The frames of one target, seen properly.
  const captured = samples([calibrationTargets(9)[0]]);
  for (const frame of captured) {
    assert.equal(
      calibrationFrameIsOutlier(frame.features, captured.map((f) => f.features)),
      false,
      "a steady look must never be rejected",
    );
  }
  // A frame captured mid-saccade: the eyes were somewhere else entirely.
  const lookingElsewhere = features(0.9, 0.9);
  assert.equal(
    calibrationFrameIsOutlier(lookingElsewhere, captured.map((f) => f.features)),
    true,
  );
  // Not enough frames yet: nothing is rejected.
  assert.equal(calibrationFrameIsOutlier(lookingElsewhere, []), false);
  assert.equal(
    calibrationFrameIsOutlier(lookingElsewhere, captured.slice(0, 3).map((f) => f.features)),
    false,
  );
});

test("the centre dot lines up a calibration whose points all sit to one side, and the check then measures it", () => {
  const model = fitGazeModel(samples(calibrationTargets(9)));
  // After calibrating, the head turns a little: every look now reads 0.18 further right.
  const shifted = (targets) => samples(targets).map((s) => ({ ...s, features: features(s.x + 0.18, s.y) }));
  const before = validateGazeModel(model, shifted(CHECK_TARGETS));
  assert.ok(before.meanError > 0.15, "the shift shows in the check");
  const drift = measureDrift(model, shifted([[0.5, 0.5]]));
  assert.ok(Math.abs(drift.features.x - 0.18) < 0.01);
  assert.ok(Math.abs(drift.features.y) < 0.01);
  const lined = { ...model, drift };
  const after = validateGazeModel(lined, shifted(CHECK_TARGETS));
  assert.ok(after.meanError < 0.01, "measured on the check's own dots, after the correction");
  lined.validation = after;
  const point = predictGaze(lined, features(0.4 + 0.18, 0.6));
  assert.ok(Math.abs(point.x - 0.4) < 0.01 && Math.abs(point.y - 0.6) < 0.01);
});

test("a centre-dot shift too large to be drift, or too few frames, is not used", () => {
  const model = fitGazeModel(samples(calibrationTargets(9)));
  const away = samples([[0.5, 0.5]]).map((s) => ({ ...s, features: features(s.x + MAX_DRIFT + 0.1, s.y) }));
  assert.equal(measureDrift(model, away).features, null);
  assert.throws(() => measureDrift(model, samples([[0.5, 0.5]]).slice(0, 5)));
});

test("the calibration keeps where this person's eyes were at its edge dots", () => {
  const model = fitGazeModel(samples(calibrationTargets(9)));
  const [near, far] = [0.05, 0.95];
  assert.equal(model.reach.minX, near);
  assert.equal(model.reach.maxX, far);
  assert.ok(Math.abs(model.reach.left - features(near, 0.5)[0] * 0.5 - features(near, 0.5)[2] * 0.5) < 0.002);
  assert.ok(model.reach.top > model.reach.bottom, "lids are more open looking up");
});

test("the raw eye dot spans its box for a person whose eyes move only a little", () => {
  // Small movements: a quarter of the range the fixed scale expected.
  const small = (x, y) => features(0.5 + (x - 0.5) * 0.25, 0.5 + (y - 0.5) * 0.25);
  const range = new EyeRange();
  let t = 0;
  for (let i = 0; i < 40; i++) range.point(small(i % 2 ? 0 : 1, i % 4 < 2 ? 0 : 1), (t += 100));
  const oneSide = range.point(small(1, 0.5), (t += 100));
  const otherSide = range.point(small(0, 0.5), (t += 100));
  assert.ok(Math.abs(oneSide.x - otherSide.x) > 0.8, "nearly the whole box between the two sides");
  // With a calibration, its edge dots set the limits.
  const model = fitGazeModel(samples(calibrationTargets(9)));
  const fresh = new EyeRange();
  const atRightEdgeDot = fresh.point(features(0.95, 0.05), 0, model);
  assert.ok(Math.abs(atRightEdgeDot.x - 0.95) < 0.02 && Math.abs(atRightEdgeDot.y - 0.05) < 0.02);
  assert.equal(fresh.point([1, 2], 0), null);
});
