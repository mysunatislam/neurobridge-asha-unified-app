import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import { FaceAnalysis } from "../public/engine/face-analysis.js";
globalThis.window = globalThis;
for (const file of [
  "utils/landmarks",
  "utils/metrics",
  "src/activity",
  "src/lip-watch",
  "src/engine",
])
  vm.runInThisContext(
    fs.readFileSync(
      new URL("../public/neuroface/" + file + ".js", import.meta.url),
      "utf8",
    ),
  );
function mesh() {
  const lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  for (const [id, x, y] of [
    [234, 0.3, 0.5],
    [454, 0.7, 0.5],
    [10, 0.5, 0.2],
    [152, 0.5, 0.8],
    [33, 0.37, 0.4],
    [263, 0.63, 0.4],
    [133, 0.43, 0.4],
    [362, 0.57, 0.4],
    [107, 0.43, 0.33],
    [336, 0.57, 0.33],
    [116, 0.4, 0.48],
    [345, 0.6, 0.48],
    [61, 0.42, 0.62],
    [291, 0.58, 0.62],
    [13, 0.5, 0.615],
    [14, 0.5, 0.625],
    [1, 0.5, 0.5],
  ])
    lm[id] = { x, y, z: 0 };
  return lm;
}
const raw = (extra = {}) => ({
  facePresent: true,
  faceQuality: 1,
  mouthSmileLeft: 0,
  mouthSmileRight: 0,
  eyeBlinkLeft: 0,
  eyeBlinkRight: 0,
  jawOpen: 0,
  yaw: 0,
  pitch: 0,
  roll: 0,
  mar: 0.06,
  earMean: 0.3,
  earLeft: 0.3,
  earRight: 0.3,
  ...extra,
});
const result = (extra = {}) => ({
  accepted: true,
  events: [],
  states: { head: "CENTER", nod: "CENTER", blink: "OPEN" },
  smile: { smileIntensity: 0, symmetryScore: 100 },
  ...extra,
});
const baseline = NF_engine.baseline();
function calibrated() {
  const a = new FaceAnalysis();
  for (let i = 0; i < 60; i++)
    a.update(mesh(), raw(), result(), baseline, i * 25);
  assert.ok(a.neutral);
  return a;
}
test("original AU geometry responds to eyebrow rise and lowering; rest is zero", () => {
  const a = calibrated();
  let s;
  const raised = mesh();
  raised[107].y -= 0.02;
  raised[336].y -= 0.02;
  for (let i = 0; i < 12; i++)
    s = a.update(raised, raw(), result(), baseline, 1600 + i * 40);
  assert.ok(s.au.values.AU1 > 90);
  assert.equal(s.au.values.AU4, 0);
  const lowered = mesh();
  lowered[107].y += 0.02;
  lowered[336].y += 0.02;
  for (let i = 0; i < 12; i++)
    s = a.update(lowered, raw(), result(), baseline, 2100 + i * 40);
  assert.ok(s.au.values.AU4 > 90);
  assert.ok(s.au.values.AU1 < 5);
});

test("neutral brow measurement is invariant to rigid head rotation, scale and translation", () => {
  const tracker = new NF_activity.Tracker(3), original = mesh();
  for (let i = 0; i < 3; i++) tracker.update(original);
  const yaw = 0.4, roll = 0.35, pitch = -0.25;
  const moved = original.map((p) => {
    const x = p.x * Math.cos(yaw) + p.z * Math.sin(yaw);
    const z = -p.x * Math.sin(yaw) + p.z * Math.cos(yaw);
    const y = p.y * Math.cos(pitch) - z * Math.sin(pitch);
    const zz = p.y * Math.sin(pitch) + z * Math.cos(pitch);
    return { x: 0.1 + 0.8 * (x * Math.cos(roll) - y * Math.sin(roll)), y: 0.1 + 0.8 * (x * Math.sin(roll) + y * Math.cos(roll)), z: zz * 0.8 };
  });
  for (let i = 0; i < 20; i++) {
    const r = tracker.update(moved);
    assert.equal(r.values.AU1, 0);
    assert.equal(r.values.AU4, 0);
  }
});

test("blink-related landmark shifts do not register as raised brows; genuine raise returns to neutral", () => {
  const a = calibrated(), raised = mesh();
  raised[107].y -= 0.025; raised[336].y -= 0.025;
  for (let t = 1600; t <= 1760; t += 40) {
    const s = a.update(raised, raw({ earLeft: 0.1, earRight: 0.1, eyeBlinkLeft: 0.9, eyeBlinkRight: 0.9 }), result(), baseline, t);
    assert.equal(s.au.values.AU1, 0);
  }
  let s;
  for (let t = 1800; t <= 2400; t += 40) s = a.update(mesh(), raw(), result(), baseline, t);
  assert.equal(s.au.values.AU1, 0);
  for (let t = 2440; t <= 2840; t += 40) s = a.update(raised, raw(), result(), baseline, t);
  assert.ok(s.au.values.AU1 > 90);
  for (let t = 2880; t <= 3400; t += 40) s = a.update(mesh(), raw(), result(), baseline, t);
  assert.equal(s.au.values.AU1, 0);
});
test("head movement and nod stay visible; observed blink counts are not duplicated from commands", () => {
  const a = calibrated();
  const s = a.update(
    mesh(),
    raw({ yaw: 24, pitch: 15, roll: 5 }),
    result({
      events: [
        { type: "NOD_COMPLETED", timestamp: 2000 },
        { type: "BLINK_COMPLETED", duration: 320, deliberate: true },
      ],
    }),
    baseline,
    2000,
  );
  assert.equal(s.head.yaw, 24);
  assert.equal(s.head.pitch, 15);
  assert.equal(s.head.label, "Head right");
  assert.equal(s.head.nodRecent, true);
  assert.equal(
    s.eye.count,
    0,
    "A command event without a measured dip must not increment observations",
  );
  for (let t = 2040; t <= 2440; t += 40)
    a.update(mesh(), raw(), result(), baseline, t);
  for (let t = 2480; t <= 2600; t += 40)
    a.update(
      mesh(),
      raw({ earLeft: 0.21, earRight: 0.21 }),
      result(),
      baseline,
      t,
    );
  let reopened;
  for (let t = 2640; t <= 2800; t += 40)
    reopened = a.update(mesh(), raw(), result(), baseline, t);
  assert.equal(reopened.eye.count, 1);
  assert.equal(reopened.eye.total, 1);
  assert.equal(reopened.eye.last.duration, 160);
});
test("corner held for 59 seconds does not flag; 60 seconds flags once", () => {
  const a = calibrated(),
    corner = mesh();
  corner[61].y += 0.025;
  let s,
    count = 0;
  for (let t = 2000; t <= 63000; t += 100) {
    s = a.update(corner, raw(), result(), baseline, t);
    if (t < 61900) assert.equal(s.lip.fired, false);
    if (s.lip.fired) count++;
  }
  assert.equal(s.lip.kind, "Corner asymmetry");
  assert.equal(s.lip.latched, true);
  assert.equal(count, 1);
});
test("lateral lip shift uses original 3.5% threshold; smile/pose/gaps do not trigger a seizure label", () => {
  const a = calibrated(),
    lateral = mesh();
  lateral[61].x += 0.02;
  lateral[291].x += 0.02;
  let s = a.update(lateral, raw(), result(), baseline, 2000);
  assert.equal(s.lip.kind, "Lateral shift");
  assert.equal(s.lip.active, true);
  s = a.update(
    lateral,
    raw(),
    result({ smile: { smileIntensity: 0.9, symmetryScore: 98 } }),
    baseline,
    2100,
  );
  assert.equal(s.lip.active, false);
  s = a.update(lateral, raw({ yaw: 40 }), result(), baseline, 2200);
  assert.equal(s.lip.active, false);
  s = a.update(lateral, raw(), result(), baseline, 30000);
  assert.equal(s.lip.duration, 0);
  s = a.update(null, raw({ facePresent: false }), result(), baseline, 30100);
  assert.equal(s.lip.latched, false);
});
test("changing lip sides resets the 60-second timer", () => {
  const a = calibrated(),
    left = mesh(),
    right = mesh();
  left[61].y += 0.025;
  right[291].y += 0.025;
  let s;
  for (let t = 2000; t <= 40000; t += 100)
    s = a.update(left, raw(), result(), baseline, t);
  assert.ok(s.lip.duration > 30);
  s = a.update(right, raw(), result(), baseline, 40100);
  assert.equal(s.lip.duration, 0);
  assert.equal(s.lip.latched, false);
});
test("a lateral lip shift present at startup cannot become the neutral reference", () => {
  const a = new FaceAnalysis(),
    shifted = mesh();
  shifted[61].x += 0.02;
  shifted[291].x += 0.02;
  let s,
    flags = 0;
  for (let t = 0; t <= 61000; t += 100) {
    s = a.update(shifted, raw(), result(), baseline, t);
    if (t < 60000) assert.equal(s.lip.fired, false);
    if (s.lip.fired) flags++;
  }
  assert.equal(a.neutral, null);
  assert.equal(a.activity.baseline, null);
  assert.equal(s.lip.kind, "Lateral shift");
  assert.equal(s.lip.active, true);
  assert.equal(s.lip.latched, true);
  assert.equal(flags, 1);
  for (let i = 0; i < 45; i++)
    s = a.update(mesh(), raw(), result(), baseline, 61100 + i * 100);
  assert.ok(a.neutral, "A relaxed centered face can still establish neutral");
  assert.equal(s.lip.latched, false);
});
test("blink, smile and head temporal defaults are preserved", () => {
  assert.equal(NF_engine.DEFAULTS.commands.blinkWindowMs, 5000);
  assert.equal(NF_engine.DEFAULTS.commands.turnWindowMs, 8000);
  assert.equal(NF_engine.DEFAULTS.smile.enter, 0.34);
  assert.equal(NF_engine.DEFAULTS.smile.exit, 0.2);
  assert.equal(NF_engine.DEFAULTS.blink.deliberateMinMs, 260);
  assert.equal(NF_engine.baseline().leftTurnEnterThreshold, 13);
});
test("a turned or tilted head is not a lip stretch: the mouth is measured in the face's own 3D frame (docs/validation)", () => {
  // The nose and forehead stand out from the face; turning the head moves them sideways against
  // the mouth in the picture. Rotate a face with depth and check that no stretch is read.
  const deep = () => {
    const lm = mesh();
    for (const i of [1, 2, 4, 5, 195, 197, 6]) lm[i] = { ...lm[i], z: -0.08 };
    for (const i of [10, 151, 9, 8, 168]) lm[i] = { ...lm[i], z: -0.03 };
    return lm;
  };
  const turn = (lm, yawDeg, rollDeg = 0) => {
    const y = (yawDeg * Math.PI) / 180, r = (rollDeg * Math.PI) / 180;
    return lm.map((p) => {
      const dx = p.x - 0.5, dy = p.y - 0.5, dz = p.z;
      const x1 = dx * Math.cos(y) + dz * Math.sin(y), z1 = -dx * Math.sin(y) + dz * Math.cos(y);
      return { x: 0.5 + x1 * Math.cos(r) - dy * Math.sin(r), y: 0.5 + x1 * Math.sin(r) + dy * Math.cos(r), z: z1 };
    });
  };
  const a = new FaceAnalysis();
  for (let i = 0; i < 60; i++) a.update(deep(), raw(), result(), baseline, i * 25);
  assert.ok(a.neutral);
  for (const [yaw, roll] of [[10, 0], [15, 0], [-15, 0], [0, 8], [12, -8]]) {
    const s = a.update(turn(deep(), yaw, roll), raw({ yaw, roll }), result(), baseline, 2000);
    assert.ok(Math.abs(s.lip.lateral) < 0.005 && Math.abs(s.lip.corner) < 0.005, `yaw ${yaw} roll ${roll}: ${s.lip.lateral} ${s.lip.corner}`);
    assert.equal(s.lip.active, false);
  }
  // A real sideways pull of the lips on the same turned face is still read.
  const pulled = deep();
  for (const i of [61, 291, 13, 14]) pulled[i] = { ...pulled[i], x: pulled[i].x + 0.02 };
  const s = a.update(turn(pulled, 15), raw({ yaw: 15 }), result(), baseline, 2100);
  assert.equal(s.lip.active, true);
});

test("the neutral reference is refreshed when the resting face geometry changes", () => {
  const a = calibrated();
  const before = { ...a.neutral };
  // The same face, resting a centimetre further to one side: the reference
  // captured at the start no longer describes where the mouth actually is.
  const moved = mesh();
  moved[61].x += 0.01;
  moved[291].x += 0.01;
  let refreshed = false;
  for (let t = 2000; t <= 8000; t += 40) {
    a.update(moved, raw(), result(), baseline, t);
    if (a.log.some((entry) => /refreshed/.test(entry.label))) refreshed = true;
  }
  assert.ok(refreshed, "a changed resting face must refresh the neutral reference");
  assert.ok(
    Math.abs(a.neutral.cornerLX - before.cornerLX) > 0.005,
    "the refreshed reference must follow the new mouth position",
  );
  // The stretch watch measures in the face's own 3D frame, so that reference has to follow too.
  assert.ok(
    Math.abs(a.neutral.lateral3d - before.lateral3d) > 0.005,
    "the 3D mouth reference the stretch watch uses must follow the new mouth position",
  );
  assert.equal(
    a.neutral.yaw,
    before.yaw,
    "the head orientation is deliberately not refreshed",
  );
});

test("the AU reference is re-anchored when it stops describing the resting face", () => {
  const tracker = new NF_activity.Tracker(5);
  for (let i = 0; i < 5; i++)
    tracker.update(mesh(), { aspect: 1, browReliable: true, neutral: true });
  const before = { ...tracker.baseline };
  // Brows, cheeks and mouth corners all shifted at once: that is what a
  // reference that no longer matches the face looks like.
  const shifted = mesh();
  shifted[107].y += 0.03;
  shifted[336].y += 0.03;
  shifted[61].y -= 0.02;
  shifted[291].y -= 0.02;
  shifted[116].y -= 0.015;
  shifted[345].y -= 0.015;
  for (let i = 0; i < 15; i++)
    tracker.update(shifted, { aspect: 1, browReliable: true, neutral: true });
  assert.notDeepEqual(tracker.baseline, before, "a stale reference must be re-anchored");
  assert.ok(tracker.values.AU4 < 20, "the readings must settle again after re-anchoring");
});

test("a single raised brow never re-anchors the AU reference", () => {
  const tracker = new NF_activity.Tracker(5);
  for (let i = 0; i < 5; i++)
    tracker.update(mesh(), { aspect: 1, browReliable: true, neutral: true });
  const before = { ...tracker.baseline };
  const raised = mesh();
  raised[107].y -= 0.03;
  raised[336].y -= 0.03;
  for (let i = 0; i < 15; i++)
    tracker.update(raised, { aspect: 1, browReliable: true, neutral: true });
  assert.deepEqual(tracker.baseline, before, "one raised brow must not move the reference");
  assert.ok(tracker.values.AU1 > 90, "and the raised brow must still be reported");
});
