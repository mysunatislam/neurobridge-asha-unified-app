// EyeSpeak's eye pictures: where the camera engine cuts each eye from the frame (eye-crop.js), and
// how the gaze model fits and uses them (gaze-engine.js). The canvas drawing itself is checked in a
// real browser by tests/eye-pictures-browser.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { EYE_CROP, eyeCropTransform, greyBoxAverage } from "../public/engine/eye-crop.js";
import {
  CHECK_TARGETS,
  EYE_IMAGE,
  calibrationTargets,
  eyeImageVector,
  extractGazeFeatures,
  fitGazeModel,
  modelUsesEyeImages,
  predictGaze,
  validateGazeModel,
} from "../public/app/everyday/gaze-engine.js";

const apply = (t, x, y) => ({ x: t.a * x + t.c * y + t.e, y: t.b * x + t.d * y + t.f });

test("the camera engine and the gaze model agree on the picture size", () => {
  assert.equal(EYE_CROP.width, EYE_IMAGE.width);
  assert.equal(EYE_CROP.height, EYE_IMAGE.height);
});

test("each eye is cut level and centred, whatever the head's tilt and distance", () => {
  for (const [angle, scale] of [[0, 1], [0.35, 1], [-0.5, 0.6], [0.2, 1.8]]) {
    const W = 640, H = 480, landmarks = [];
    // Corners of the image-left eye (33 -> 133) and the image-right eye (362 -> 263).
    const place = (a, b, cx, cy) => {
      const half = 22 * scale;
      landmarks[a] = { x: (cx - half * Math.cos(angle)) / W, y: (cy - half * Math.sin(angle)) / H };
      landmarks[b] = { x: (cx + half * Math.cos(angle)) / W, y: (cy + half * Math.sin(angle)) / H };
    };
    place(33, 133, 260, 230);
    place(362, 263, 380, 230 + 120 * Math.sin(angle));
    for (const [eye, [a, b]] of [[0, [33, 133]], [1, [362, 263]]]) {
      const t = eyeCropTransform(landmarks, W, H, eye, 48, 30);
      const p = apply(t, landmarks[a].x * W, landmarks[a].y * H), q = apply(t, landmarks[b].x * W, landmarks[b].y * H);
      // Both corners on the middle row, symmetric about the middle column, one box width apart / 1.7.
      assert.ok(Math.abs(p.y - 15) < 1e-9 && Math.abs(q.y - 15) < 1e-9, `level at angle ${angle}`);
      assert.ok(Math.abs(p.x + q.x - 48) < 1e-9, "centred");
      assert.ok(Math.abs(q.x - p.x - 48 / EYE_CROP.boxWidth) < 1e-9, "scaled by the eye's width");
    }
  }
  assert.equal(eyeCropTransform([], 640, 480, 0, 48, 30), null, "no corners, no picture");
});

test("pictures are averaged down to grey", () => {
  const rgba = new Uint8ClampedArray(6 * 3 * 4);
  for (let i = 0; i < 18; i++) rgba.set(i % 6 < 3 ? [255, 255, 255, 255] : [0, 0, 0, 255], i * 4);
  assert.deepEqual([...greyBoxAverage(rgba, 6, 3, 3)], [255, 0]);
});

// Synthetic eyes: a dark iris on a light eye, its position set by where the person looks. As on a
// webcam, the iris is about 40% of the eye's width.
const N = EYE_IMAGE.width * EYE_IMAGE.height;
function eyes(x, y, noise = 0, seed = 1) {
  let s = seed;
  const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5);
  const pixels = new Uint8Array(2 * N);
  for (let e = 0; e < 2; e++)
    for (let j = 0; j < EYE_IMAGE.height; j++)
      for (let i = 0; i < EYE_IMAGE.width; i++) {
        const px = 5 + 6 * x, py = 3.5 + 3 * y;
        const d = Math.hypot(i - px, j - py);
        pixels[e * N + j * EYE_IMAGE.width + i] = Math.max(0, Math.min(255, 200 - 150 * Math.exp(-(d * d) / 10) + noise * rand()));
      }
  return { width: EYE_IMAGE.width, height: EYE_IMAGE.height, pixels };
}
// Landmark features that say little: the iris barely moves and is noisy (a weak webcam).
function weakFeatures(x, y, seed) {
  let state = (seed * 2654435761) % 2147483647 || 1;
  const noise = Array.from({ length: 10 }, () => (state = (state * 48271) % 2147483647) / 2147483647 - 0.5);
  const n = (k) => noise[k] * 0.04;
  return [(x - 0.5) * 0.02 + n(1), (y - 0.5) * 0.01 + n(2), (x - 0.5) * 0.02 + n(3), (y - 0.5) * 0.01 + n(4), n(5), 0.3 + n(6), n(7), 0.28 + n(8), 0.29 + n(9)];
}
// Landmark features from a good webcam: the iris moves clearly and the noise is small.
function cleanFeatures(x, y, seed) {
  const f = weakFeatures(x, y, seed);
  return [(x - 0.5) * 0.4 + f[0] * 0.02, (y - 0.5) * 0.3 + f[1] * 0.02, (x - 0.5) * 0.38 + f[2] * 0.02, (y - 0.5) * 0.32 + f[3] * 0.02, f[4], f[5], f[6], 0.28 + (0.5 - y) * 0.05, 0.29 + (0.5 - y) * 0.05];
}
let seed = 1;
const frames = (targets, perTarget, pictures = true, features = weakFeatures, pictureNoise = 12) =>
  targets.flatMap(([x, y]) =>
    Array.from({ length: perTarget }, () => {
      seed++;
      return { x, y, features: features(x, y, seed), image: pictures ? eyeImageVector(eyes(x, y, pictureNoise, seed)) : null };
    }),
  );

test("eye pictures are evened out for light, and refused when missing, misshapen or flat", () => {
  const v = eyeImageVector(eyes(0.5, 0.5));
  assert.equal(v.length, 2 * N);
  const first = v.slice(0, N), mean = first.reduce((a, b) => a + b, 0) / N;
  assert.ok(Math.abs(mean) < 1e-12, "each eye has zero mean");
  const brighter = eyes(0.5, 0.5);
  brighter.pixels = brighter.pixels.map((p) => Math.min(255, p * 0.8 + 30));
  const w = eyeImageVector(brighter);
  assert.ok(Math.max(...v.map((a, i) => Math.abs(a - w[i]))) < 0.01, "a brighter, flatter frame reads the same");
  assert.equal(eyeImageVector(null), null);
  assert.equal(eyeImageVector({ width: 12, height: 10, pixels: new Uint8Array(240) }), null);
  assert.equal(eyeImageVector({ width: 16, height: 10, pixels: new Uint8Array(320).fill(90) }), null, "a covered eye");
  const features = extractGazeFeatures(null, 640, 480, eyes(0.5, 0.5));
  assert.equal(features.valid, false, "pictures never stand in for a face");
});

test("a calibration with eye pictures reads them, and is far more accurate where the iris says little", () => {
  const model = fitGazeModel(frames(calibrationTargets(9), 24));
  assert.ok(modelUsesEyeImages(model));
  model.validation = validateGazeModel(model, frames(CHECK_TARGETS, 8));
  assert.ok(model.validation.passed, `check passes from the pictures: mean ${model.validation.meanError}`);
  assert.equal(model.validation.source, "eyes", "the check keeps the pictures for this person");
  assert.ok(model.validation.eyesMeanError < model.validation.featuresMeanError, "and says what they changed");
  const without = fitGazeModel(frames(calibrationTargets(9), 24, false));
  assert.equal(modelUsesEyeImages(without), false);
  without.validation = validateGazeModel(without, frames(CHECK_TARGETS, 8, false));
  assert.ok(without.validation.meanError > model.validation.meanError * 3, `features alone: mean ${without.validation.meanError}`);

  // A look between the calibration dots, never seen: the pictures put it in the right place.
  const look = frames([[0.3, 0.7]], 1)[0];
  const p = predictGaze(model, look.features, { image: look.image });
  assert.equal(p.source, "eyes");
  assert.ok(Math.hypot(p.x - 0.3, p.y - 0.7) < 0.08, `between dots: ${p.x}, ${p.y}`);
  // A frame without pictures still gets a point, from the features alone.
  const q = predictGaze(model, look.features);
  assert.equal(q.valid, true);
  assert.equal(q.source, "features");
});

test("the check drops the pictures for a person whose face points are already better", () => {
  // Clear iris movement, and blurry, noisy pictures: the features win at the check's new dots.
  const model = fitGazeModel(frames(calibrationTargets(9), 24, true, cleanFeatures, 120));
  assert.ok(modelUsesEyeImages(model), "the pictures were fitted");
  model.validation = validateGazeModel(model, frames(CHECK_TARGETS, 8, true, cleanFeatures, 120));
  assert.equal(model.validation.source, "features");
  assert.ok(model.validation.featuresMeanError <= model.validation.eyesMeanError);
  assert.equal(model.validation.meanError, model.validation.featuresMeanError, "the check reports what will be used");
  // From then on every frame, pictures or not, gets its point from the features.
  const look = frames([[0.3, 0.7]], 1, true, cleanFeatures, 120)[0];
  assert.equal(predictGaze(model, look.features, { image: look.image }).source, "features");
  // A check without pictures uses the features too.
  const blind = validateGazeModel(model, frames(CHECK_TARGETS, 8, false, cleanFeatures));
  assert.equal(blind.source, "features");
  assert.equal(blind.eyesMeanError, null);
});

test("the picture model is only fitted when nearly every calibration frame had pictures", () => {
  const all = frames(calibrationTargets(9), 20);
  all.forEach((s, i) => { if (i % 5 === 0) s.image = null; });
  assert.equal(modelUsesEyeImages(fitGazeModel(all)), false, "80% pictured is not enough");
  all.forEach((s, i) => { if (i % 5 === 0 && i % 10 !== 0) s.image = eyeImageVector(eyes(s.x, s.y, 12, i)); });
  assert.equal(modelUsesEyeImages(fitGazeModel(all)), true, "90% is");
});

test("a remembered calibration with pictures survives storage, and a damaged one is refused", () => {
  const model = fitGazeModel(frames(calibrationTargets(9), 20));
  model.validation = validateGazeModel(model, frames(CHECK_TARGETS, 8));
  const stored = JSON.parse(JSON.stringify(model));
  assert.ok(JSON.stringify(model).length < 40000, "small enough for local storage");
  const look = frames([[0.7, 0.3]], 1)[0];
  const opts = { image: look.image, requireValidation: false };
  const a = predictGaze(model, look.features, opts), b = predictGaze(stored, look.features, opts);
  assert.equal(a.source, "eyes");
  assert.equal(b.source, "eyes");
  assert.ok(Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9);
  const damaged = JSON.parse(JSON.stringify(model));
  damaged.image.weights.x.pop();
  assert.equal(predictGaze(damaged, look.features, opts).valid, false);
});

test("fitting a long calibration with pictures is quick enough for the end of the dots", () => {
  const started = performance.now();
  fitGazeModel(frames(calibrationTargets(9), 40));
  assert.ok(performance.now() - started < 3000, `took ${Math.round(performance.now() - started)} ms`);
});
