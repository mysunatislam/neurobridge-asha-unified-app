import test from "node:test";
import assert from "node:assert/strict";
import {
  CHECK_TARGETS,
  DwellSelector,
  EYE_SIZE,
  EyeRange,
  GlanceDetector,
  MAX_DRIFT,
  REACH,
  calibrationFrameIsOutlier,
  calibrationTargets,
  distanceAdvice,
  gazeConfidence,
  extractGazeFeatures,
  fitGazeModel,
  measureDrift,
  predictGaze,
  reachAdvice,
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
  // Each eye is 0.1 of the image wide, for the distance guide.
  assert.ok(Math.abs(extractGazeFeatures(landmarks).eyeSize - 0.1) < 1e-9);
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

// Features as a real webcam reads them: looking toward the screen's left moves both irises toward
// larger values (iris x is measured from the right eye corner toward the left), and looking up opens
// the lids. `right`/`left` scale each eye's movement, for eyes that move unequally.
function eyes({ x = 0.5, y = 0.5, right = 1, left = 1, nose = 0, jitter = 0 } = {}) {
  const shake = () => (Math.random() - 0.5) * 2 * jitter;
  return [
    (0.5 - x) * 0.14 * right + shake(),
    0.01 + (y - 0.5) * 0.02 * right,
    0.03 + (0.5 - x) * 0.14 * left + shake(),
    0.01 + (y - 0.5) * 0.02 * left,
    nose,
    0.3,
    0,
    0.35 + (0.5 - y) * 0.13 * right,
    0.36 + (0.5 - y) * 0.13 * left,
  ];
}

test("EyeSpeak's distance guide asks to come closer until the eyes are big enough in the camera", () => {
  assert.equal(distanceAdvice(0.03), "closer");
  assert.equal(distanceAdvice(EYE_SIZE.far + 0.01), "ok");
  assert.equal(distanceAdvice(EYE_SIZE.near + 0.01), "back");
  assert.equal(distanceAdvice(undefined), "closer");
  assert.equal(distanceAdvice(NaN), "closer");
});

test("EyeSpeak's calibration guide waits until the eyes, not the head, have moved toward an outer dot", () => {
  const centre = eyes();
  // Already looking at the top left corner.
  assert.deepEqual(reachAdvice(centre, eyes({ x: 0.05, y: 0.05 }), { x: 0.05, y: 0.05 }), { reached: true, x: null, y: null, head: false });
  // Eyes only halfway up and not left at all: say which way, both directions.
  const halfway = reachAdvice(centre, eyes({ x: 0.5, y: 0.45 }), { x: 0.05, y: 0.05 });
  assert.equal(halfway.reached, false);
  assert.equal(halfway.x, "left");
  assert.equal(halfway.y, "up");
  // The bottom right corner, reached only to the right.
  const down = reachAdvice(centre, eyes({ x: 0.95, y: 0.5 }), { x: 0.95, y: 0.95 });
  assert.deepEqual([down.reached, down.x, down.y], [false, null, "down"]);
  // A head turned toward the dot with the eyes still: not reached, and it says to move only the eyes.
  const head = reachAdvice(centre, eyes({ nose: REACH.head * 2 }), { x: 0.05, y: 0.5 });
  assert.deepEqual([head.reached, head.x, head.head], [false, "left", true]);
  // Inner dots and the centre are not guided.
  assert.equal(reachAdvice(centre, centre, { x: 0.5, y: 0.5 }).reached, true);
  assert.equal(reachAdvice(centre, centre, { x: 0.75, y: 0.25 }).reached, true);
  // Bad input is never "reached".
  assert.equal(reachAdvice(null, centre, { x: 0.05, y: 0.05 }).reached, false);
  assert.equal(reachAdvice(centre, [1, 2], { x: 0.05, y: 0.05 }).reached, false);
});

test("EyeSpeak's calibration guide follows the eye that moves when one eye moves much less", () => {
  const centre = eyes({ left: 0.1 });
  // The left eye barely moves, the right eye reaches the corner: that counts.
  assert.equal(reachAdvice(centre, eyes({ x: 0.05, y: 0.05, left: 0.1 }), { x: 0.05, y: 0.05 }).reached, true);
  assert.equal(reachAdvice(centre, eyes({ x: 0.95, y: 0.95, left: 0.1 }), { x: 0.95, y: 0.95 }).reached, true);
  // The calibration records how far each eye travelled, for glances.
  const grid = calibrationTargets(9).flatMap(([x, y]) => Array.from({ length: 8 }, () => ({ x, y, features: eyes({ x, y, left: 0.1 }) })));
  const model = fitGazeModel(grid);
  assert.ok(model.reach.rightEye > model.reach.leftEye * 5, "the right eye travelled much further");
});

/** Feeds frames every `ms` from `t`, and returns the glances seen and the time after. */
function feedGlances(detector, frames, t, ms = 100) {
  const seen = [];
  for (const f of frames) {
    const g = detector.update(f, t);
    if (g) seen.push(g);
    t += ms;
  }
  return { seen, t };
}
const repeat = (n, make) => Array.from({ length: n }, make);

test("EyeSpeak glances: a quick look to the screen's left or right edge chooses that side, once", () => {
  const detector = new GlanceDetector();
  let r = feedGlances(detector, repeat(15, () => eyes({ jitter: 0.004 })), 0);
  assert.deepEqual(r.seen, [], "resting eyes with jitter are not a glance");
  assert.equal(detector.ready, true);
  r = feedGlances(detector, repeat(10, () => eyes({ x: 0.03, jitter: 0.004 })), r.t);
  assert.deepEqual(r.seen, ["left"], "one glance, however long the eyes stay");
  assert.ok(detector.heldFor(r.t - 100) >= 700, "how long the eyes stayed there");
  // Back to the middle, then the right edge.
  r = feedGlances(detector, repeat(6, () => eyes({ jitter: 0.004 })), r.t);
  assert.equal(detector.heldFor(r.t), 0);
  r = feedGlances(detector, repeat(4, () => eyes({ x: 0.97 })), r.t);
  assert.deepEqual(r.seen, ["right"]);
  // A second look to the right needs the eyes to come back first.
  r = feedGlances(detector, [...repeat(2, () => eyes({ x: 0.75 })), ...repeat(3, () => eyes({ x: 0.97 }))], r.t);
  assert.deepEqual(r.seen, []);
});

test("EyeSpeak glances: slow drift, a head turn and closed eyes are not glances", () => {
  const detector = new GlanceDetector();
  let r = feedGlances(detector, repeat(15, () => eyes()), 0);
  // Over 3 seconds the eyes drift to the left edge: a new resting place, not a choice.
  r = feedGlances(detector, repeat(30, (_, i) => eyes({ x: 0.5 - (0.47 * (i + 1)) / 30 })), r.t);
  assert.deepEqual(r.seen, []);
  // The head turns left while the eyes stay on the screen: the irises move right inside the eyes.
  const still = new GlanceDetector();
  r = feedGlances(still, repeat(15, () => eyes()), 0);
  r = feedGlances(still, repeat(5, () => eyes({ x: 0.97, nose: REACH.head * 2 })), r.t);
  assert.deepEqual(r.seen, []);
  // Closed or lost eyes pause it without a choice.
  assert.equal(still.update(null, r.t), null);
  assert.equal(still.update([1, 2, 3], r.t), null);
});

test("EyeSpeak glances work when one eye moves much less, with or without a calibration", () => {
  for (const model of [null, fitGazeModel(calibrationTargets(9).flatMap(([x, y]) => Array.from({ length: 8 }, () => ({ x, y, features: eyes({ x, y, left: 0.15 }) }))))]) {
    const detector = new GlanceDetector({ model });
    let r = feedGlances(detector, repeat(15, () => eyes({ left: 0.15, jitter: 0.004 })), 0);
    r = feedGlances(detector, repeat(4, () => eyes({ x: 0.03, left: 0.15, jitter: 0.004 })), r.t);
    assert.deepEqual(r.seen, ["left"], model ? "calibrated" : "uncalibrated");
    r = feedGlances(detector, repeat(6, () => eyes({ left: 0.15, jitter: 0.004 })), r.t);
    r = feedGlances(detector, repeat(4, () => eyes({ x: 0.97, left: 0.15, jitter: 0.004 })), r.t);
    assert.deepEqual(r.seen, ["right"], model ? "calibrated" : "uncalibrated");
  }
  // At 6 face results a second, with one in-between frame on the way.
  const slow = new GlanceDetector();
  let r = feedGlances(slow, repeat(10, () => eyes()), 0, 167);
  r = feedGlances(slow, [eyes({ x: 0.03 }), eyes({ x: 0.3 }), eyes({ x: 0.03 })], r.t, 167);
  assert.deepEqual(r.seen, ["left"]);
});

test("EyeSpeak's confidence accepts a real, wobbly face and still refuses a mis-tracked iris or a turned head", () => {
  // A face like a webcam's: the head, its tilt and each lid wobble on their own, not only with gaze.
  let seed = 3;
  const noise = (size) => {
    seed = (seed * 16807) % 2147483647;
    return ((seed / 2147483647) * 2 - 1) * size;
  };
  const wobbly = (x, y) =>
    eyes({ x, y, jitter: 0.006 }).map((value, index) => value + [0, 0.003, 0, 0.003, 0.02, 0.015, 0.012, 0.02, 0.02][index] * (noise(1) + noise(1)) / 2);
  const grid = calibrationTargets(9).flatMap(([x, y]) => Array.from({ length: 12 }, () => ({ x, y, features: wobbly(x, y) })));
  const model = fitGazeModel(grid);
  // Fresh looks anywhere on the screen, as wobbly as the calibration: nearly all accepted.
  const looks = Array.from({ length: 400 }, () => wobbly(0.1 + noise(0.4) + 0.4, 0.1 + noise(0.4) + 0.4));
  const accepted = looks.filter((f) => gazeConfidence(model, f) >= 0.5).length;
  assert.ok(accepted >= looks.length * 0.95, `only ${accepted} of ${looks.length} clean looks were accepted`);
  // One iris mis-tracked by 0.2 eye widths, or the head turned well beyond the calibration: refused.
  const misTracked = looks.filter((f) => gazeConfidence(model, f.map((v, i) => (i === 0 ? v + 0.2 : v))) >= 0.5).length;
  assert.ok(misTracked <= looks.length * 0.02, `${misTracked} mis-tracked frames were accepted`);
  const turned = looks.filter((f) => gazeConfidence(model, f.map((v, i) => (i === 4 ? v + 0.25 : v))) >= 0.5).length;
  assert.ok(turned <= looks.length * 0.02, `${turned} turned-head frames were accepted`);
});

test("the check also measures left-to-right error alone, for boards in a single row", () => {
  // Up and down drift (the lids read lower than at calibration) but left to right stays true:
  // the whole error is large, the left-to-right part small, and never larger than the whole.
  const model = fitGazeModel(samples(calibrationTargets(9)));
  const drifted = CHECK_TARGETS.flatMap(([x, y]) =>
    Array.from({ length: 10 }, (_, index) => ({ x, y, features: features(x + (index % 2 ? 0.001 : -0.001), y + 0.2) })),
  );
  const v = validateGazeModel(model, drifted);
  assert.ok(v.meanError > 0.15, `whole error ${v.meanError}`);
  assert.ok(v.meanErrorX < 0.03 && v.p90ErrorX < 0.03, `left to right ${v.meanErrorX}, ${v.p90ErrorX}`);
  const clean = validateGazeModel(model, samples(CHECK_TARGETS));
  assert.ok(clean.meanErrorX <= clean.meanError + 1e-9 && clean.p90ErrorX <= clean.p90Error + 1e-9);
});

test("a calibration with the head held still still follows the eyes when the head moves a little", () => {
  // Calibration asks for the head to stay still, so the head cues barely vary. Ordinary head
  // movement afterwards must not read as a big look, nor make every frame "different from the
  // calibration" (the cursor came and went on the board). A real head turn is still refused.
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
  const still = (f) => f.map((v, i) => (i >= 4 && i <= 6 ? v + rand() * 0.001 : v + rand() * 0.002));
  const model = fitGazeModel(calibrationTargets(9).flatMap(([x, y]) => Array.from({ length: 10 }, () => ({ x, y, features: still(features(x, y)) }))));
  model.validation = { passed: true, meanError: 0.05, p90Error: 0.08 };
  let usable = 0, total = 0, worst = 0;
  for (const [x, y] of [[0.3, 0.3], [0.7, 0.4], [0.5, 0.5], [0.35, 0.7], [0.8, 0.8]])
    for (let k = 0; k < 40; k++) {
      // Natural head movement: nose x ±0.03, nose y ±0.015, roll ±0.02.
      const f = features(x, y).map((v, i) => v + (i === 4 ? rand() * 0.03 : i === 5 ? rand() * 0.015 : i === 6 ? rand() * 0.02 : rand() * 0.002));
      total++;
      const p = predictGaze(model, f);
      if (p.valid && gazeConfidence(model, f) >= 0.5) {
        usable++;
        worst = Math.max(worst, Math.hypot(p.x - x, p.y - y));
      }
    }
  assert.ok(usable / total >= 0.95, `usable ${usable}/${total}`);
  assert.ok(worst < 0.08, `worst error ${worst}`);
  const turned = features(0.5, 0.5).map((v, i) => (i === 4 ? v + 0.15 : v));
  assert.ok(gazeConfidence(model, turned) < 0.5, "a head turned well away is refused");
});
