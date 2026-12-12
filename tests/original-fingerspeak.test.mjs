import { createRequire } from "node:module";
import fs from "node:fs";
import vm from "node:vm";
const require = createRequire(import.meta.url);
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  resampleSequence,
  inDistribution,
  orderedHands,
  packHands,
  buildModelInput,
  upgradeLegacyFrame,
  classifyPose,
  classifyPoseRule,
  poseProbabilities,
  PoseTracker,
} = vm.runInThisContext(
  "(function(module){" +
    fs.readFileSync(
      new URL("../public/neuroface/src/fingerspeak-signal.js", import.meta.url),
      "utf8",
    ) +
    ";return module.exports;})",
)({ exports: {} });

const frame = (t, value) => ({ t, feat: Array(63).fill(value) });

test("FingerSpeak samples a continuous gesture without extrapolating the edges", () => {
  const frames = Array.from({ length: 29 }, (_, i) => frame(i * 32, i / 28));
  const sampled = resampleSequence(frames, 20, 900);
  assert.equal(sampled.length, 20);
  assert.equal(sampled[0][0], 0);
  assert.equal(sampled.at(-1)[0], 1);
  assert.ok(sampled.every((row) => row.every(Number.isFinite)));
});

test("FingerSpeak rejects too-short, gapped, duplicate, and invalid captures", () => {
  assert.equal(resampleSequence([frame(0, 0), frame(900, 1)], 20, 900), null);
  const gapped = [
    ...Array.from({ length: 8 }, (_, i) => frame(i * 35, 0)),
    ...Array.from({ length: 8 }, (_, i) => frame(600 + i * 35, 1)),
  ];
  assert.equal(resampleSequence(gapped, 20, 900), null);
  const duplicate = Array.from({ length: 30 }, (_, i) =>
    frame(Math.floor(i / 2) * 60, i),
  );
  assert.equal(resampleSequence(duplicate, 20, 900), null);
  const invalid = Array.from({ length: 30 }, (_, i) => frame(i * 31, i));
  invalid[10].feat[5] = NaN;
  assert.equal(resampleSequence(invalid, 20, 900), null);
});

test("unknown-gesture gate only accepts the class actually predicted", () => {
  const prototypes = [
    { centroid: [0, 0], spread: 0.1 },
    { centroid: [3, 3], spread: 0.1 },
  ];
  assert.equal(inDistribution([0.04, 0.02], prototypes, 0, 2.2), true);
  assert.equal(inDistribution([0.04, 0.02], prototypes, 1, 2.2), false);
  assert.equal(inDistribution([0.04, 0.02], null, 0, 2.2), false);
  assert.equal(inDistribution([NaN, 0], prototypes, 0, 2.2), false);
});

function hand(offset = 0, extended = [1, 1, 1, 1]) {
  const lm = Array.from({ length: 21 }, () => ({
    x: 0.5 + offset,
    y: 0.65,
    z: 0,
  }));
  lm[0] = { x: 0.45 + offset, y: 0.85, z: 0 };
  [
    [5, 6, 7, 8],
    [9, 10, 11, 12],
    [13, 14, 15, 16],
    [17, 18, 19, 20],
  ].forEach((chain, i) => {
    const x = 0.32 + i * 0.09 + offset;
    const ys = extended[i]
      ? [0.55, 0.45, 0.35, 0.25]
      : [0.55, 0.45, 0.53, 0.61];
    chain.forEach((index, j) => {
      lm[index] = { x, y: ys[j], z: 0 };
    });
  });
  [
    [1, 0.39, 0.69],
    [2, 0.34, 0.62],
    [3, 0.29, 0.55],
    [4, 0.24, 0.48],
  ].forEach(([index, x, y]) => {
    lm[index] = { x: x + offset, y, z: 0 };
  });
  return lm;
}

test("two detected hands retain separate stable slots and produce 201 model features", () => {
  const left = hand(-0.12),
    right = hand(0.12, [0, 0, 0, 0]);
  const ordered = orderedHands({
    landmarks: [right, left],
    handednesses: [[{ categoryName: "Right" }], [{ categoryName: "Left" }]],
  });
  assert.deepEqual(
    ordered.map((h) => h.label),
    ["left", "right"],
  );
  const raw = packHands(ordered);
  assert.equal(raw.length, 128);
  assert.deepEqual(raw.slice(-2), [1, 1]);
  const features = buildModelInput(Array.from({ length: 20 }, () => raw));
  assert.equal(features.length, 20);
  assert.equal(features[0].length, 201);
  assert.ok(features.every((row) => row.every(Number.isFinite)));
  const single = packHands(ordered.slice(0, 1));
  assert.deepEqual(single.slice(-2), [1, 0]);
  assert.equal(buildModelInput([single])[0].length, 201);
  const rightOnly = packHands([{ lm: hand(0.12), label: "right" }]);
  assert.deepEqual(rightOnly.slice(-2), [1, 0]); // either hand uses the primary slot
});

test("single-hand profiles migrate and a mid-gesture hand-count change is rejected", () => {
  const legacy = Array(63).fill(0.2),
    upgraded = upgradeLegacyFrame(legacy);
  assert.equal(upgraded.length, 128);
  assert.deepEqual(upgraded.slice(-2), [1, 0]);
  const one = packHands([{ lm: hand(), label: "left" }]);
  const two = packHands([
    { lm: hand(), label: "left" },
    { lm: hand(0.12), label: "right" },
  ]);
  const frames = Array.from({ length: 29 }, (_, i) => ({
    t: i * 32,
    feat: i < 15 ? one : two,
  }));
  assert.equal(resampleSequence(frames, 20, 900), null);
});

test("built-in pose preview recognizes simple shapes after a short stable hold", () => {
  assert.equal(classifyPose(hand(0, [1, 1, 1, 1])).name, "Open palm");
  assert.equal(classifyPose(hand(0, [0, 0, 0, 0])).name, "Closed fingers");
  assert.equal(classifyPose(hand(0, [1, 0, 0, 0])).name, "Index extended");
  assert.equal(
    classifyPose(hand(0, [1, 1, 0, 0])).name,
    "Two fingers extended",
  );
  const tracker = new PoseTracker(180),
    hands = [{ lm: hand(), label: "left" }];
  assert.equal(tracker.update(hands, 0)[0].pose, "Observing…");
  assert.equal(tracker.update(hands, 200)[0].pose, "Open palm");
  // A detection that flickers for a moment keeps the pose, marked stale so
  // it is never taken for a fresh reading. A hand that is really gone is
  // cleared once the grace has passed.
  assert.equal(tracker.update([], 250)[0].pose, "Open palm");
  assert.equal(tracker.update([], 250)[0].stale, true);
  assert.equal(tracker.update([], 700).length, 0);
});

// A finger bent by `bend` radians at each of its two middle joints (0 = straight).
function bentHand(bends) {
  const lm = hand(0, [1, 1, 1, 1]).map((p) => ({ ...p }));
  [
    [5, 6, 7, 8],
    [9, 10, 11, 12],
    [13, 14, 15, 16],
    [17, 18, 19, 20],
  ].forEach((chain, i) => {
    let { x, y } = lm[chain[0]], dir = -Math.PI / 2;
    chain.slice(1).forEach((index, j) => {
      if (j > 0) dir += bends[i];
      x += Math.cos(dir) * 0.1;
      y += Math.sin(dir) * 0.1;
      lm[index] = { x, y, z: 0 };
    });
  });
  return lm;
}

test("pose rule (the fallback): limits from the public-data validation (docs/validation)", () => {
  // A loosely folded little finger (about 50 on the openness scale) still counts as folded.
  const loose = bentHand([0, 0, Math.PI, 0.98]);
  const openness = classifyPoseRule(loose).openness;
  assert.ok(openness[4] > 30 && openness[4] < 60, `little finger openness ${openness[4]}`);
  assert.equal(classifyPoseRule(loose).name, "Two fingers extended");
  // Between the two limits the finger is undecided, so no pose is named.
  const half = bentHand([0, 0, Math.PI, 0.7]);
  const o = classifyPoseRule(half).openness[4];
  assert.ok(o > 60 && o < 80, `little finger openness ${o}`);
  assert.equal(classifyPoseRule(half).name, "Other hand pose");
  // Middle, ring and little finger is also three fingers.
  assert.equal(classifyPoseRule(hand(0, [0, 1, 1, 1])).name, "Three fingers extended");
  assert.equal(classifyPoseRule(hand(0, [1, 1, 1, 0])).name, "Three fingers extended");
});

test("learned pose reader names real held-out hands (MediaPipe RPS sample, landmarks only)", () => {
  const { hands } = JSON.parse(fs.readFileSync(new URL("./fixtures/rps-hand-landmarks.json", import.meta.url), "utf8"));
  const toLm = (a) => a.map(([x, y, z]) => ({ x, y, z }));
  let right = 0;
  for (const h of hands) {
    const p = poseProbabilities(toLm(h.lm));
    assert.ok(p.every(Number.isFinite) && Math.abs(p.reduce((a, b) => a + b, 0) - 1) < 1e-9);
    if (classifyPose(toLm(h.lm)).name === h.truth) right++;
  }
  assert.ok(right >= hands.length - 1, `${right}/${hands.length} right`);
  // A hand it cannot read still falls back to the rule rather than guessing.
  assert.equal(classifyPose([]).name, "Unclear");
});
