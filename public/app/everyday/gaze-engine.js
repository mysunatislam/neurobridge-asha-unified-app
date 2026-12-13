// Personalized screen mapping. Coordinates and validation errors are fractions of
// the viewport, rather than degrees of visual angle or medical measurements.
// v2 adds how open each eye is (2026-12-13). The upper lid follows the eye up and down, and on
// laptop webcams the iris alone says little about up and down: on MPIIFaceGaze (15 people, ridge
// picked on half of them, scored on the other half) the up-down error fell from 0.160 to 0.130 of
// the screen and the right tile on 6 tiles rose from 62.7% to 68.1%
// (docs/validation/PUBLIC_DATA_VALIDATION.md). A v1 calibration has 7 features and is not reused.
// v3 adds small grey pictures of both eyes (public/engine/eye-crop.js), when the camera engine sends
// them. Each person's calibration fits the pictures together with the features above, so nothing is
// learned from other people. With the same protocol the average error fell from 16.8% to 11.6% of the
// screen, up-down from 13.1% to 8.7%, and the right tile on 9 tiles rose from 52.7% to 68.8%.
// Pictures fitted from only nine dots can also interpolate worse than good features, so the target
// check measures both on its three new dots and keeps the pictures only when they did better for this
// person (validation.source). A frame without pictures still gets a point from the features alone.
export const GAZE_MODEL_VERSION = "asha-gaze-eyes-v3";
/** Pixels per eye picture; the camera engine's EYE_CROP must match. */
export const EYE_IMAGE = { width: 16, height: 10 };
const IMAGE_SIZE = 2 * EYE_IMAGE.width * EYE_IMAGE.height;
// Picked on MPIIFaceGaze (half the people, scored on the other half): ridge 1e-4 to 3e-4 per sample,
// the features at half the weight of the pictures. The stronger end is kept for noisier video.
const IMAGE_RIDGE = 3e-4;
const FEATURE_WEIGHT_WITH_IMAGE = 0.5;
// The picture model is fitted only when nearly every calibration frame had pictures.
const IMAGE_SHARE = 0.9;
const FEATURE_COUNT = 9;
// Feature order: right iris x, y; left iris x, y; nose x, y; roll; right lid, left lid.
const IRIS_FEATURES = 4;
const LID_FEATURES = [7, 8];
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const average = (values) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

/**
 * The outer dots sit at the screen's edges (5% in), so a calibration records where this person's
 * irises and lids go at the edges themselves, and the edge is their own limit rather than a guess
 * drawn past the last dot. Someone whose eyes cannot turn far is mapped from their own range.
 * With the dots further in (12%), a look at an edge tile had to be extrapolated, and the lids close
 * faster near the bottom than the middle, so bottom-edge looks overshot and were dropped. On one
 * team member's 25-dot laptop recording (2026-12-13, scored on 8 edge dots neither layout used),
 * edge dots cut the mean error from 22.1% to 17.6% of the screen (up-down 18.6% to 11.5%) and
 * kept 85% of frames instead of 75%. One person, so it shows the direction, not a population figure.
 */
export const CALIBRATION_EDGE = 0.05;

export function calibrationTargets(count = 9) {
  const near = CALIBRATION_EDGE, far = 1 - CALIBRATION_EDGE;
  if (count === 5)
    return [
      [near, near],
      [far, near],
      [0.5, 0.5],
      [near, far],
      [far, far],
    ];
  if (count !== 9 && count !== 16)
    throw new Error("Choose 5, 9 or 16 calibration points.");
  const third = (far - near) / 3;
  const positions =
    count === 9 ? [near, 0.5, far] : [near, near + third, far - third, far];
  return positions.flatMap((y, row) =>
    (row % 2 ? [...positions].reverse() : positions).map((x) => [x, y]),
  );
}

export const CHECK_TARGETS = [
  [0.33, 0.28],
  [0.69, 0.56],
  [0.38, 0.73],
];

/**
 * The camera engine's eye pictures ({ width, height, pixels }: grey 0-255, one eye after the other)
 * as the vector the gaze model reads: each eye's brightness and contrast evened out, so a lamp or a
 * cloud changes nothing. Null when there are none, they have the wrong size, or an eye is a flat
 * patch (covered, dark, or cut off by the frame edge).
 * @param {{ width: number, height: number, pixels: ArrayLike<number> } | null | undefined} eyes
 * @returns {number[] | null}
 */
export function eyeImageVector(eyes) {
  const { width, height, pixels } = eyes ?? {};
  if (width !== EYE_IMAGE.width || height !== EYE_IMAGE.height || !pixels || pixels.length !== IMAGE_SIZE)
    return null;
  const out = new Array(IMAGE_SIZE), half = IMAGE_SIZE / 2, scale = 1 / Math.sqrt(IMAGE_SIZE);
  for (let start = 0; start < IMAGE_SIZE; start += half) {
    let mean = 0;
    for (let i = start; i < start + half; i++) {
      if (!Number.isFinite(pixels[i])) return null;
      mean += pixels[i] / half;
    }
    let variance = 0;
    for (let i = start; i < start + half; i++) variance += (pixels[i] - mean) ** 2 / half;
    const deviation = Math.sqrt(variance);
    if (deviation < 2) return null;
    for (let i = start; i < start + half; i++) out[i] = ((pixels[i] - mean) / deviation) * scale;
  }
  return out;
}

/**
 * Iris positions within each rotated eye, head offsets and roll, and how open each eye is; and, when
 * the camera engine sent them, the eye pictures as `image` (null otherwise).
 * @param {{ x: number, y: number, z?: number }[] | null | undefined} landmarks
 * @param {number} [width]
 * @param {number} [height]
 * @param {{ width: number, height: number, pixels: ArrayLike<number> } | null} [eyes]
 */
export function extractGazeFeatures(landmarks, width = 640, height = 480, eyes = null) {
  const invalid = (reason) => ({ valid: false, reason });
  if (!Array.isArray(landmarks) || landmarks.length < 478)
    return invalid(
      "Iris landmarks are unavailable. Touch and switch input are available.",
    );
  if (!(width > 0 && height > 0))
    return invalid("Camera dimensions are unavailable.");
  const indices = [33, 133, 362, 263, 159, 145, 386, 374, 468, 473, 1];
  const points = {};
  for (const index of indices) {
    const point = landmarks[index];
    if (
      !point ||
      !Number.isFinite(point.x) ||
      !Number.isFinite(point.y) ||
      point.x < 0.01 ||
      point.x > 0.99 ||
      point.y < 0.01 ||
      point.y > 0.99
    )
      return invalid("Keep your whole face in view.");
    points[index] = { x: point.x * width, y: point.y * height };
  }
  function eye(first, last, iris, upper, lower) {
    const a = points[first],
      b = points[last];
    const size = distance(a, b);
    if (size < width * 0.018) return null;
    const u = { x: (b.x - a.x) / size, y: (b.y - a.y) / size };
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const dx = points[iris].x - middle.x,
      dy = points[iris].y - middle.y;
    return {
      middle,
      x: (dx * u.x + dy * u.y) / size,
      y: (-dx * u.y + dy * u.x) / size,
      openness: distance(points[upper], points[lower]) / size,
    };
  }
  const right = eye(33, 133, 468, 159, 145);
  const left = eye(362, 263, 473, 386, 374);
  if (!right || !left) return invalid("Move a little closer to the camera.");
  if (Math.min(right.openness, left.openness) < 0.07)
    return invalid("Gaze selection pauses while either eye is closed.");
  if (
    [right, left].some(
      (value) => Math.abs(value.x) > 0.65 || Math.abs(value.y) > 0.5,
    )
  )
    return invalid(
      "Eye tracking is unstable. Face the screen in steady light.",
    );
  const eyeDistance = distance(right.middle, left.middle);
  if (eyeDistance < width * 0.07 || eyeDistance > width * 0.6)
    return invalid(
      "Adjust the camera distance so both eyes are clearly visible.",
    );
  const roll = Math.atan2(
    left.middle.y - right.middle.y,
    left.middle.x - right.middle.x,
  );
  if (Math.abs(roll) > 0.6)
    return invalid("Return to a comfortable upright head position.");
  const middle = {
    x: (right.middle.x + left.middle.x) / 2,
    y: (right.middle.y + left.middle.y) / 2,
  };
  const nx = (points[1].x - middle.x) / eyeDistance;
  const ny = (points[1].y - middle.y) / eyeDistance;
  return {
    valid: true,
    values: [right.x, right.y, left.x, left.y, nx, ny, roll, right.openness, left.openness],
    openness: Math.min(right.openness, left.openness),
    image: eyeImageVector(eyes),
  };
}

const hasImage = (sample) =>
  Array.isArray(sample?.image) && sample.image.length === IMAGE_SIZE && sample.image.every(Number.isFinite);

/** The vector the picture model reads: the pictures, then the features scaled by the calibration. */
function imageModelInput(model, features, image) {
  const weight = FEATURE_WEIGHT_WITH_IMAGE / Math.sqrt(FEATURE_COUNT);
  return [...image, ...features.map((value, index) => (weight * (value - model.mean[index])) / model.scale[index])];
}

/** Solves (A) x = b for each b, A symmetric positive definite (the ridge normal equations). */
function solveSymmetric(matrix, rhs) {
  const n = matrix.length, lower = matrix.map(() => new Float64Array(n));
  for (let i = 0; i < n; i++)
    for (let j = 0; j <= i; j++) {
      let sum = matrix[i][j];
      for (let k = 0; k < j; k++) sum -= lower[i][k] * lower[j][k];
      if (i === j) {
        if (!(sum > 1e-12)) throw new Error("Calibration could not be fitted. Capture it again.");
        lower[i][i] = Math.sqrt(sum);
      } else lower[i][j] = sum / lower[j][j];
    }
  return rhs.map((b) => {
    const y = new Float64Array(n), x = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let sum = b[i];
      for (let k = 0; k < i; k++) sum -= lower[i][k] * y[k];
      y[i] = sum / lower[i][i];
    }
    for (let i = n - 1; i >= 0; i--) {
      let sum = y[i];
      for (let k = i + 1; k < n; k++) sum -= lower[k][i] * x[k];
      x[i] = sum / lower[i][i];
    }
    return x;
  });
}

const round = (value) => Number(value.toPrecision(6));

/** Ridge regression from pictures and features to the screen, on this person's calibration frames. */
function fitImageModel(model, samples) {
  const rows = samples.map((sample) => imageModelInput(model, sample.features, sample.image));
  const n = rows.length, size = rows[0].length;
  const mean = new Float64Array(size);
  for (const row of rows) for (let i = 0; i < size; i++) mean[i] += row[i] / n;
  const target = { x: average(samples.map((s) => s.x)), y: average(samples.map((s) => s.y)) };
  const normal = Array.from({ length: size }, () => new Float64Array(size));
  const rhsX = new Float64Array(size), rhsY = new Float64Array(size);
  rows.forEach((row, r) => {
    const centred = row.map((value, i) => value - mean[i]);
    for (let i = 0; i < size; i++) {
      const value = centred[i];
      rhsX[i] += value * (samples[r].x - target.x);
      rhsY[i] += value * (samples[r].y - target.y);
      for (let j = 0; j <= i; j++) normal[i][j] += value * centred[j];
    }
  });
  for (let i = 0; i < size; i++) {
    for (let j = 0; j < i; j++) normal[j][i] = normal[i][j];
    normal[i][i] += IMAGE_RIDGE * n;
  }
  const [wx, wy] = solveSymmetric(normal, [rhsX, rhsY]);
  return {
    mean: Array.from(mean, round),
    weights: { x: Array.from(wx, round), y: Array.from(wy, round) },
    target: { x: round(target.x), y: round(target.y) },
    samples: n,
  };
}

function checkedSamples(samples) {
  if (!Array.isArray(samples))
    throw new Error("Calibration samples are missing.");
  for (const sample of samples) {
    if (
      !Array.isArray(sample.features) ||
      sample.features.length !== FEATURE_COUNT ||
      sample.features.some(
        (value) => !Number.isFinite(value) || Math.abs(value) > 20,
      ) ||
      !Number.isFinite(sample.x) ||
      !Number.isFinite(sample.y) ||
      sample.x < 0 ||
      sample.x > 1 ||
      sample.y < 0 ||
      sample.y > 1
    )
      throw new Error("Calibration contains an invalid observation.");
  }
  return samples;
}

function solve(matrix, rhs) {
  const rows = matrix.map((row, index) => [...row, rhs[index]]);
  const size = rhs.length;
  for (let column = 0; column < size; column++) {
    let pivot = column;
    for (let row = column + 1; row < size; row++) {
      if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column]))
        pivot = row;
    }
    if (Math.abs(rows[pivot][column]) < 1e-10)
      throw new Error("Calibration could not be fitted. Capture it again.");
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
    const divisor = rows[column][column];
    for (let k = column; k <= size; k++) rows[column][k] /= divisor;
    for (let row = 0; row < size; row++) {
      if (row === column) continue;
      const factor = rows[row][column];
      for (let k = column; k <= size; k++)
        rows[row][k] -= factor * rows[column][k];
    }
  }
  return rows.map((row) => row[size]);
}

function fittedPoint(model, features, image = null) {
  if (model.image && Array.isArray(image) && image.length === IMAGE_SIZE) {
    const input = imageModelInput(model, features, image);
    let x = model.image.target.x, y = model.image.target.y;
    for (let i = 0; i < input.length; i++) {
      const centred = input[i] - model.image.mean[i];
      x += model.image.weights.x[i] * centred;
      y += model.image.weights.y[i] * centred;
    }
    return { x, y };
  }
  const vector = [
    1,
    ...features.map(
      (value, index) => (value - model.mean[index]) / model.scale[index],
    ),
  ];
  const dot = (weights) =>
    weights.reduce((sum, value, index) => sum + value * vector[index], 0);
  return { x: dot(model.weights.x), y: dot(model.weights.y) };
}

export function fitGazeModel(observations, { ridge = 0.05 } = {}) {
  const samples = checkedSamples(observations);
  const targets = new Set(samples.map((sample) => `${sample.x},${sample.y}`));
  if (samples.length < 30 || targets.size < 5)
    throw new Error(
      "Capture at least five targets with six usable frames each.",
    );
  if (
    Math.max(...samples.map((sample) => sample.x)) -
      Math.min(...samples.map((sample) => sample.x)) <
      0.5 ||
    Math.max(...samples.map((sample) => sample.y)) -
      Math.min(...samples.map((sample) => sample.y)) <
      0.5
  )
    throw new Error("Calibration must cover the screen.");
  const mean = Array.from({ length: FEATURE_COUNT }, (_, index) =>
    average(samples.map((sample) => sample.features[index])),
  );
  const variance = mean.map((value, index) =>
    average(samples.map((sample) => (sample.features[index] - value) ** 2)),
  );
  if (
    Math.max(variance[0], variance[2]) < 1e-5 ||
    Math.max(variance[1], variance[3]) < 1e-5
  )
    throw new Error(
      "Eye movement did not vary enough. Look at each target before capture.",
    );
  const scale = variance.map((value) => Math.max(0.001, Math.sqrt(value)));
  const vectors = samples.map((sample) => [
    1,
    ...sample.features.map(
      (value, index) => (value - mean[index]) / scale[index],
    ),
  ]);
  const size = FEATURE_COUNT + 1;
  const normal = Array.from({ length: size }, () => Array(size).fill(0));
  const rhsX = Array(size).fill(0),
    rhsY = Array(size).fill(0);
  vectors.forEach((vector, index) => {
    for (let row = 0; row < size; row++) {
      rhsX[row] += vector[row] * samples[index].x;
      rhsY[row] += vector[row] * samples[index].y;
      for (let column = 0; column < size; column++)
        normal[row][column] += vector[row] * vector[column];
    }
  });
  for (let index = 0; index < size; index++)
    normal[index][index] += index === 0 ? 1e-8 : ridge;
  const model = {
    version: GAZE_MODEL_VERSION,
    mean,
    scale,
    domain: mean.map((_, index) => ({
      min: Math.min(...samples.map((sample) => sample.features[index])),
      max: Math.max(...samples.map((sample) => sample.features[index])),
    })),
    weights: { x: solve(normal, rhsX), y: solve(normal, rhsY) },
    reach: edgeReach(samples),
    samples: samples.length,
    targets: targets.size,
    createdAt: new Date().toISOString(),
    validation: null,
  };
  const squared = samples.map((sample) => {
    const point = fittedPoint(model, sample.features);
    return (point.x - sample.x) ** 2 + (point.y - sample.y) ** 2;
  });
  model.fitError = Math.sqrt(average(squared));
  const pictured = samples.filter(hasImage);
  if (pictured.length >= Math.max(30, samples.length * IMAGE_SHARE)) {
    model.image = fitImageModel(model, pictured);
    model.image.fitError = Math.sqrt(
      average(pictured.map((sample) => {
        const point = fittedPoint(model, sample.features, sample.image);
        return (point.x - sample.x) ** 2 + (point.y - sample.y) ** 2;
      })),
    );
  }
  return model;
}

/**
 * Where this person's eyes were at the calibration's outermost dots: the iris (left-right, the mean
 * of both eyes) at the leftmost and rightmost columns, and how open the lids were (up-down; the iris
 * barely moves up and down on a webcam) at the top and bottom rows, with those dots' positions.
 * These are the person's own limits, used to scale the raw eye dot (EyeRange). Null when the dots
 * do not differ enough to say.
 */
function edgeReach(samples) {
  const iris = (s) => (s.features[0] + s.features[2]) / 2;
  const lids = (s) => (s.features[LID_FEATURES[0]] + s.features[LID_FEATURES[1]]) / 2;
  const median = (values) => {
    const sorted = [...values].sort((a, b) => a - b), mid = sorted.length >> 1;
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  };
  const xs = samples.map((s) => s.x), ys = samples.map((s) => s.y);
  const at = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
  const near = (a, b) => Math.abs(a - b) < 0.02;
  const reach = {
    left: median(samples.filter((s) => near(s.x, at.minX)).map(iris)),
    right: median(samples.filter((s) => near(s.x, at.maxX)).map(iris)),
    top: median(samples.filter((s) => near(s.y, at.minY)).map(lids)),
    bottom: median(samples.filter((s) => near(s.y, at.maxY)).map(lids)),
    ...at,
  };
  if (Math.abs(reach.right - reach.left) < 0.01 || Math.abs(reach.bottom - reach.top) < 0.01) return null;
  return Object.fromEntries(Object.entries(reach).map(([key, value]) => [key, round(value)]));
}

/**
 * The raw eye dot: where the eyes point, scaled to how far this person's eyes move, as { x, y } from
 * 0 to 1 (0 = looking left, or up). After a calibration its edge dots set the limits (model.reach);
 * before one, the 5th to 95th percentile of the last 15 seconds does, so looking to each side moves
 * the dot across its box whatever the person's range. A fixed scale left some people's dot moving
 * a few millimetres. It is a tracking preview, not the calibrated gaze point.
 */
export class EyeRange {
  constructor({ windowMs = 15000, minIris = 0.06, minLids = 0.05 } = {}) {
    this.windowMs = windowMs;
    this.minIris = minIris;
    this.minLids = minLids;
    this.trail = [];
  }

  /**
   * @param {number[]} values the gaze features of one frame
   * @param {number} t its time, in milliseconds
   * @param {any} [model] a calibration; its edge dots set the limits when it has them
   * @returns {{ x: number, y: number } | null}
   */
  point(values, t, model = null) {
    if (!Array.isArray(values) || values.length !== FEATURE_COUNT || !Number.isFinite(t)) return null;
    const iris = (values[0] + values[2]) / 2;
    const lids = (values[LID_FEATURES[0]] + values[LID_FEATURES[1]]) / 2;
    if (!Number.isFinite(iris) || !Number.isFinite(lids)) return null;
    this.trail.push({ iris, lids, t });
    while (this.trail.length && this.trail[0].t < t - this.windowMs) this.trail.shift();
    const clamp = (value) => Math.min(1, Math.max(0, value));
    const r = model?.reach;
    if (r && [r.left, r.right, r.top, r.bottom, r.minX, r.maxX, r.minY, r.maxY].every(Number.isFinite))
      return {
        x: clamp(r.minX + ((iris - r.left) / (r.right - r.left)) * (r.maxX - r.minX)),
        y: clamp(r.minY + ((lids - r.top) / (r.bottom - r.top)) * (r.maxY - r.minY)),
      };
    const span = (key, least) => {
      const sorted = this.trail.map((sample) => sample[key]).sort((a, b) => a - b);
      let low = sorted[Math.floor((sorted.length - 1) * 0.05)], high = sorted[Math.ceil((sorted.length - 1) * 0.95)];
      if (high - low < least) {
        const middle = (high + low) / 2;
        low = middle - least / 2;
        high = middle + least / 2;
      }
      return { low, high };
    };
    // Looking left moves both irises toward the camera image's right (larger values); open lids look up.
    const h = span("iris", this.minIris), v = span("lids", this.minLids);
    return { x: clamp((h.high - iris) / (h.high - h.low)), y: clamp((v.high - lids) / (v.high - v.low)) };
  }
}

/** True when this calibration reads the eye pictures (frames without them use the features alone). */
export const modelUsesEyeImages = (model) => !!model?.image;

// The shape of a model does not change once it is fitted, so it is checked once per model rather
// than once per camera frame.
const modelShapes = new WeakMap();
function modelShapeIsValid(model) {
  if (typeof model !== "object" || model === null) return false;
  const known = modelShapes.get(model);
  if (known !== undefined) return known;
  const ok =
    model.version === GAZE_MODEL_VERSION &&
    [model.mean, model.scale].every(
      (row) =>
        Array.isArray(row) &&
        row.length === FEATURE_COUNT &&
        row.every(Number.isFinite),
    ) &&
    model.scale.every((value) => value > 0) &&
    Array.isArray(model.domain) &&
    model.domain.length === FEATURE_COUNT &&
    model.domain.every(
      (domain) =>
        Number.isFinite(domain?.min) && Number.isFinite(domain?.max),
    ) &&
    [model.weights?.x, model.weights?.y].every(
      (row) =>
        Array.isArray(row) &&
        row.length === FEATURE_COUNT + 1 &&
        row.every(Number.isFinite),
    ) &&
    (model.image === undefined ||
      (Array.isArray(model.image?.mean) &&
        model.image.mean.length === IMAGE_SIZE + FEATURE_COUNT &&
        [model.image.mean, model.image.weights?.x, model.image.weights?.y].every(
          (row) => Array.isArray(row) && row.length === IMAGE_SIZE + FEATURE_COUNT && row.every(Number.isFinite),
        ) &&
        Number.isFinite(model.image.target?.x) &&
        Number.isFinite(model.image.target?.y)));
  modelShapes.set(model, ok);
  return ok;
}

/**
 * Below this, an observation does not fit the calibration well enough to be
 * treated as a look at anything.
 *
 * The confidence is how far the observation sits from the surface the
 * calibration describes: a blink, a half-closed eye or a face turning away
 * does not fit it, and must not drive a selection. It is a quality signal
 * for the caller, not a probability and not an accuracy claim.
 */
export const MIN_GAZE_CONFIDENCE = 0.5;

/**
 * How well an observation fits the calibration.
 *
 * The ridge model maps a seven-feature vector to a screen point, so the
 * observations the calibration was built from lie on a surface the model
 * describes: the two weight vectors span it. Whatever part of an
 * observation the model cannot explain is its distance from that surface,
 * and that is what a frame with a distorted iris looks like - a blink, a
 * half-closed eye, a face turning away from the screen.
 *
 * This is a quality signal for the caller, not a probability, not an
 * accuracy claim, and it does not change whether a prediction is valid.
 */
export function gazeConfidence(model, features) {
  if (
    typeof model !== "object" ||
    model === null ||
    !Array.isArray(features) ||
    features.length !== FEATURE_COUNT ||
    features.some((value) => !Number.isFinite(value)) ||
    !Array.isArray(model.mean) ||
    !Array.isArray(model.scale) ||
    !Array.isArray(model.domain) ||
    !Array.isArray(model.weights?.x) ||
    !Array.isArray(model.weights?.y)
  )
    return 0;
  // The standardised observation.
  const v = features.map((value, index) => {
    const scale = Math.max(1e-6, model.scale[index] ?? 1);
    return (value - (model.mean[index] ?? 0)) / scale;
  });
  const a = model.weights.x.slice(1);
  const b = model.weights.y.slice(1);
  // Only the features the model actually uses describe the calibration
  // surface. A feature the fit gave no weight to carries no information
  // about where the person is looking, and its own noise would otherwise
  // decide the confidence on its own.
  const strongest = Math.max(
    ...a.map((value, index) => Math.max(Math.abs(value), Math.abs(b[index] ?? 0))),
    1e-9,
  );
  const used = a
    .map((_, index) => index)
    .filter(
      (index) =>
        Math.max(Math.abs(a[index]), Math.abs(b[index] ?? 0)) >= 0.05 * strongest,
    );
  if (!used.length) return 1;
  const pick = (row) => used.map((index) => row[index]);
  const ua = pick(a);
  const ub = pick(b);
  const uv = pick(v);
  const dot = (u, w) => u.reduce((sum, value, index) => sum + value * w[index], 0);
  const aa = dot(ua, ua),
    ab = dot(ua, ub),
    bb = dot(ub, ub),
    av = dot(ua, uv),
    bv = dot(ub, uv);
  const det = aa * bb - ab * ab;
  // A model whose two weight vectors do not span a plane cannot say anything
  // about distance, so it does not lower the confidence.
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return 1;
  const alpha = (av * bb - bv * ab) / det;
  const beta = (bv * aa - av * ab) / det;
  let residual = 0;
  for (let index = 0; index < uv.length; index++) {
    const off = uv[index] - (alpha * ua[index] + beta * ub[index]);
    residual += off * off;
  }
  residual = Math.sqrt(residual);
  // How wide the calibration is, in the same standardised units: an
  // observation as far from the calibrated surface as the calibration is
  // wide has no confidence left.
  const halfRange = Math.max(
    ...used.map((index) => {
      const domain = model.domain[index] ?? { min: 0, max: 0 };
      const scale = Math.max(1e-6, model.scale[index] ?? 1);
      return Math.abs((domain.max - domain.min) / 2 / scale);
    }),
    1e-6,
  );
  return Math.max(0, Math.min(1, 1 - residual / halfRange));
}

/**
 * Is this captured frame far from the other frames of the same target?
 *
 * A frame captured mid-saccade is labelled with the target the person was
 * meant to be looking at, and that label is wrong, so it poisons the fit.
 * The frames already captured for that target say what this person's eyes
 * look like when they are on it, so a frame that is far from all of them is
 * not a frame of that target.
 *
 * Only the iris features are compared. The head offset and roll features
 * change when the person moves their head, and every frame of a capture
 * would then look different; only the iris says where the eyes are.
 *
 * The rule is deliberately generous. It needs a few frames before it will
 * reject anything, and it rejects only what no reasonable reading of the
 * target could produce.
 */
export function calibrationFrameIsOutlier(features, captured) {
  if (!Array.isArray(features) || features.length !== FEATURE_COUNT) return false;
  if (!Array.isArray(captured) || captured.length < 4) return false;
  const IRIS = IRIS_FEATURES;
  // The smallest difference that counts as different, in feature units. The
  // capture jitter is far below this, so a steady look is never rejected.
  const floor = 0.01;
  for (let index = 0; index < IRIS; index++) {
    const values = captured.map((frame) => frame[index]).filter(Number.isFinite);
    if (values.length < 4) return false;
    const sorted = [...values].sort((x, y) => x - y);
    const middle = Math.floor(sorted.length / 2);
    const median =
      sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    const deviations = values.map((value) => Math.abs(value - median));
    const madMedian = deviations
      .slice()
      .sort((x, y) => x - y)[Math.floor(deviations.length / 2)];
    const scale = Math.max(1.4826 * madMedian, floor);
    if (Math.abs(features[index] - median) > 4 * scale) return true;
  }
  return false;
}

/**
 * How far past the screen edge a prediction may land and still count as a look at the edge.
 *
 * Webcam gaze is noisy (on laptop-webcam photos the error is about a fifth of the screen), so
 * a look at a tile on the edge lands past the edge about as often as inside it. Such points used
 * to be thrown away, and the pointer vanished whenever someone looked toward a side or the top.
 * Now a point up to this far outside is pulled back onto the edge; a point further out is
 * still not a look at the screen.
 */
export const EDGE_MARGIN = 0.2;

/**
 * @param {any} model
 * @param {number[]} features
 * @param {{ requireValidation?: boolean, edgeMargin?: number, image?: number[] | null }} [options]
 */
export function predictGaze(
  model,
  features,
  { requireValidation = true, edgeMargin = EDGE_MARGIN, image = null } = {},
) {
  const modelShapeValid =
    modelShapeIsValid(model) &&
    [model.mean, model.scale].every(
      (row) =>
        Array.isArray(row) &&
        row.length === FEATURE_COUNT &&
        row.every(Number.isFinite),
    ) &&
    model.scale.every((value) => value > 0) &&
    Array.isArray(model.domain) &&
    model.domain.length === FEATURE_COUNT &&
    model.domain.every(
      (domain) => Number.isFinite(domain?.min) && Number.isFinite(domain?.max),
    ) &&
    [model.weights?.x, model.weights?.y].every(
      (row) =>
        Array.isArray(row) &&
        row.length === FEATURE_COUNT + 1 &&
        row.every(Number.isFinite),
    );
  if (
    !modelShapeValid ||
    !Array.isArray(features) ||
    features.length !== FEATURE_COUNT ||
    features.some((value) => !Number.isFinite(value))
  )
    return { valid: false, reason: "Calibrate gaze first." };
  if (requireValidation && !model.validation?.passed)
    return {
      valid: false,
      reason: "Complete the target check before enabling gaze selection.",
    };
  for (let index = 0; index < FEATURE_COUNT; index++) {
    const domain = model.domain[index];
    // The lids get a narrow margin: a half-closed eye is not a look further down.
    const margin = Math.max(
      index < IRIS_FEATURES ? 0.09 : LID_FEATURES.includes(index) ? 0.04 : 0.12,
      (domain.max - domain.min) * 0.35,
    );
    if (
      features[index] < domain.min - margin ||
      features[index] > domain.max + margin
    )
      return {
        valid: false,
        reason:
          "Your head or eyes moved outside calibration. Recalibrate if needed.",
      };
  }
  // The target check decides, per person, whether the pictures are used at all.
  const fromImage = !!model.image && hasImage({ image }) && model.validation?.source !== "features";
  const raw = fittedPoint(model, features, fromImage ? image : null);
  // The centre dot's shift (measureDrift), for the reading this point came from.
  const shift = model.drift?.[fromImage ? "eyes" : "features"];
  if (Number.isFinite(shift?.x) && Number.isFinite(shift?.y)) {
    raw.x -= shift.x;
    raw.y -= shift.y;
  }
  const margin = Number.isFinite(edgeMargin) ? Math.max(0, edgeMargin) : 0;
  if (
    !Number.isFinite(raw.x) ||
    !Number.isFinite(raw.y) ||
    raw.x < -margin ||
    raw.x > 1 + margin ||
    raw.y < -margin ||
    raw.y > 1 + margin
  )
    return { valid: false, reason: "Look toward the center of a large tile." };
  const point = {
    x: Math.min(1, Math.max(0, raw.x)),
    y: Math.min(1, Math.max(0, raw.y)),
  };
  return {
    valid: true,
    ...point,
    // True when the point was past the edge and has been pulled back onto it.
    atEdge: point.x !== raw.x || point.y !== raw.y,
    // Whether this point came from the eye pictures or from the features alone.
    source: fromImage ? "eyes" : "features",
    error: model.validation?.p90Error ?? null,
    // How well this observation fits the calibration. Additive: `valid` and
    // `error` mean exactly what they meant before.
    confidence: gazeConfidence(model, features),
  };
}

/** A centre-dot shift larger than this is a look somewhere else, not drift. */
export const MAX_DRIFT = 0.35;

/**
 * How far this calibration's points sit from a dot the person is looking at (the centre dot shown
 * between the calibration and the target check), for both readings: `{ features, eyes, samples }`,
 * each `{ x, y }` to subtract, the median of the frames so a stray frame does not move it.
 *
 * A small head turn or shift after calibrating moves every point the same way. On one team member's
 * check (2026-12-13) all three check dots read 16-20% of the screen too far right with up-down nearly
 * exact; the shift measured at one dot and taken off the other two cut the mean error from 18% to
 * 6-8%, and the next calibration, with the centre dot, measured 9% (90th percentile 14%, 6 tiles).
 * Two runs of one person, so a direction, not a population figure. Eye trackers run the same check. The target check measures afterwards on its
 * own dots, so it still reports the error with the correction, not instead of it.
 */
export function measureDrift(model, observations) {
  const samples = checkedSamples(observations);
  if (samples.length < 6) throw new Error("The centre dot needs six usable observations.");
  const undrifted = { ...model, drift: null };
  const median = (values) => {
    const sorted = [...values].sort((a, b) => a - b), mid = sorted.length >> 1;
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  };
  const shiftFor = (withPictures) => {
    const offsets = samples
      .map((sample) => {
        const image = withPictures ? sample.image ?? null : null;
        const point = predictGaze(undrifted, sample.features, { requireValidation: false, image, edgeMargin: 1 });
        return point.valid && (!withPictures || point.source === "eyes") ? point : null;
      })
      // The dot is at the centre, so a shift below MAX_DRIFT is never cut by the edge clamp.
      .map((point, index) => point && { x: point.x - samples[index].x, y: point.y - samples[index].y })
      .filter(Boolean);
    if (offsets.length < 6) return null;
    const x = median(offsets.map((o) => o.x)), y = median(offsets.map((o) => o.y));
    if (Math.abs(x) > MAX_DRIFT || Math.abs(y) > MAX_DRIFT) return null;
    return { x: round(x), y: round(y) };
  };
  return {
    features: shiftFor(false),
    eyes: model.image ? shiftFor(true) : null,
    samples: samples.length,
    measuredAt: new Date().toISOString(),
  };
}

export function validateGazeModel(model, observations) {
  const samples = checkedSamples(observations);
  const groups = new Map();
  for (const sample of samples) {
    const key = `${sample.x},${sample.y}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(sample);
  }
  if (groups.size < 3 || [...groups.values()].some((group) => group.length < 6))
    throw new Error(
      "The target check needs three targets with six usable observations each.",
    );
  // Measured as if no check had happened yet, so an earlier check's choice does not decide this one.
  const fresh = { ...model, validation: null };
  const measure = (withPictures) => {
    const errors = samples
      .map((sample) => {
        const point = predictGaze(fresh, sample.features, {
          requireValidation: false,
          image: withPictures ? sample.image ?? null : null,
        });
        return point.valid
          ? Math.hypot(point.x - sample.x, point.y - sample.y)
          : 1;
      })
      .sort((a, b) => a - b);
    return { meanError: average(errors), p90Error: errors[Math.ceil(errors.length * 0.9) - 1] };
  };
  const features = measure(false);
  // The pictures are kept only when the check had them and they were more accurate on its new dots.
  const pictured = !!model.image && samples.filter(hasImage).length >= samples.length * IMAGE_SHARE;
  const eyes = pictured ? measure(true) : null;
  const useEyes = !!eyes && eyes.meanError < features.meanError;
  const { meanError, p90Error } = useEyes ? eyes : features;
  return {
    passed: meanError <= 0.06 && p90Error <= 0.09,
    meanError,
    p90Error,
    source: useEyes ? "eyes" : "features",
    // Both results, so a person (or a pilot log) can see what the pictures changed.
    featuresMeanError: features.meanError,
    eyesMeanError: eyes?.meanError ?? null,
    targets: groups.size,
    samples: samples.length,
    checkedAt: new Date().toISOString(),
  };
}

/** A target must remain visible continuously. Repeated selection needs release. */
export class DwellSelector {
  constructor({ dwellMs = 1100, releaseMs = 400, maxGapMs = 350 } = {}) {
    this.dwellMs = Number.isFinite(dwellMs)
      ? Math.max(800, Math.min(1500, dwellMs))
      : 1100;
    this.releaseMs = Number.isFinite(releaseMs)
      ? Math.max(200, Math.min(1000, releaseMs))
      : 400;
    this.maxGapMs = Number.isFinite(maxGapMs)
      ? Math.max(100, Math.min(1000, maxGapMs))
      : 350;
    this.reset();
  }
  reset() {
    this.target = null;
    this.startedAt = null;
    this.lastTime = null;
    this.locked = null;
    this.releaseAt = null;
    this.progress = 0;
  }
  update(target, timestamp, valid = true) {
    if (!Number.isFinite(timestamp)) return null;
    const gap = this.lastTime === null ? 0 : timestamp - this.lastTime;
    this.lastTime = timestamp;
    if (!valid || gap < 0 || gap > this.maxGapMs) {
      this.target = null;
      this.startedAt = null;
      this.releaseAt = null;
      this.progress = 0;
      return null;
    }
    if (this.locked !== null) {
      if (target === this.locked) {
        this.releaseAt = null;
        this.progress = 0;
        return null;
      }
      this.releaseAt ??= timestamp;
      if (timestamp - this.releaseAt < this.releaseMs) return null;
      this.locked = null;
      this.releaseAt = null;
    }
    if (!target) {
      this.target = null;
      this.startedAt = null;
      this.progress = 0;
      return null;
    }
    if (target !== this.target) {
      this.target = target;
      this.startedAt = timestamp;
    }
    this.progress = Math.min(1, (timestamp - this.startedAt) / this.dwellMs);
    if (this.progress < 1) return null;
    this.locked = target;
    this.target = null;
    this.startedAt = null;
    this.progress = 0;
    return target;
  }
  /** Ignore `target` until the gaze has left it, as after a selection. For a layout that changes under a still gaze. */
  hold(target) {
    this.locked = target ?? null;
    this.releaseAt = null;
    this.target = null;
    this.startedAt = null;
    this.progress = 0;
  }
}
