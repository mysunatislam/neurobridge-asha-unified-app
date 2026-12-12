import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import { GuidedCalibration } from "../public/engine/calibration.js";
for (const name of ["engine", "calibration"])
  vm.runInThisContext(
    fs.readFileSync(
      new URL("../public/neuroface/src/" + name + ".js", import.meta.url),
      "utf8",
    ),
  );
function frame(t) {
  return {
    timestamp: t,
    facePresent: true,
    faceQuality: 1,
    poseValid: true,
    blendshapesValid: true,
    faceSize: 0.4,
    inFrame: true,
    centerX: 0.5,
    centerY: 0.5,
    brightness: 130,
    fps: 25,
    poseSpeed: 0,
    earLeft: 0.3,
    earRight: 0.3,
    earMean: 0.3,
    eyeBlinkLeft: 0,
    eyeBlinkRight: 0,
    mouthSmileLeft: 0.02,
    mouthSmileRight: 0.02,
    cheekSquintLeft: 0,
    cheekSquintRight: 0,
    mouthPucker: 0,
    jawOpen: 0,
    mouthClose: 1,
    yaw: 0,
    pitch: 0,
    roll: 0,
    mouthCornerLeftX: 0.2,
    mouthCornerRightX: -0.2,
    mouthCornerLeftY: 0,
    mouthCornerRightY: 0,
  };
}
test("neutral only captures live valid frames, no timer-only fake calibration", () => {
  const c = new GuidedCalibration({
    eyes: "reliable",
    lips: "none",
    head: "none",
  });
  for (let t = 0; t < 10000; t += 40)
    c.update({ ...frame(t), facePresent: false });
  assert.equal(c.index, 0);
  for (let t = 10000; t < 13500; t += 40) c.update(frame(t));
  assert.equal(c.index, 1);
  assert.equal(c.step.id, "rapidBlink");
  assert.equal(c.baseline.neutralEARLeft, 0.3);
});
test("stationary face cannot complete gesture enrollment", () => {
  const c = new GuidedCalibration({
    eyes: "reliable",
    lips: "none",
    head: "none",
  });
  for (let t = 0; t < 16000; t += 40) c.update(frame(t));
  assert.equal(c.index, 1);
  assert.equal(c.step.id, "rapidBlink");
  assert.equal(c.enabled.length, 0);
});
test("unavailable capabilities are not required and skip does not enable them", () => {
  const c = new GuidedCalibration({ eyes: "none", lips: "none", head: "none" });
  assert.equal(c.steps.length, 1);
  const d = new GuidedCalibration({
    eyes: "reliable",
    lips: "none",
    head: "none",
  });
  for (let t = 0; t < 3400; t += 40) d.update(frame(t));
  d.skip();
  assert.equal(d.step, undefined);
  assert.deepEqual(d.enabled, []);
});

test("eye-only patient enrolls a real rapid triple and separate longer confirmations", () => {
  const c = new GuidedCalibration({ eyes: "reliable", lips: "none", head: "none" });
  let t = 0;
  const hold = (ms, closed = false) => {
    for (let end = t + ms; t < end; t += 40) c.update({ ...frame(t), ...(closed ? { earLeft: 0.18, earRight: 0.18, earMean: 0.18, eyeBlinkLeft: 0.6, eyeBlinkRight: 0.6 } : {}) });
  };
  hold(4000);
  assert.equal(c.step.id, "rapidBlink");
  for (let i = 0; i < 3; i++) { hold(160, true); hold(240); }
  assert.equal(c.step.id, "confirmBlink");
  assert.deepEqual(c.enabled, [], "a triple alone does not enable unverified confirmation");
  hold(800);
  for (let i = 0; i < 3; i++) { hold(480, true); hold(800); }
  assert.equal(c.step, undefined);
  assert.deepEqual(c.enabled, ["RAPID_BLINK_REQUEST", "BLINK_CONFIRM"]);
  assert.equal(c.baseline.blinkIntent.version, 1);
  assert.ok(c.baseline.blinkIntent.confirmMin > c.baseline.blinkIntent.rapidMin);
});

test("blink steps survive the short pauses between camera frames that browsers often have", () => {
  // 15 fps with a 280 ms pause in every open stretch: the one-frame rate then drops under 8 fps.
  // Before 2026-12-07 each pause failed the quality check and wiped the counted blinks.
  const c = new GuidedCalibration({ eyes: "reliable", lips: "none", head: "none" });
  let t = 0;
  const step = (closed) => c.update({ ...frame(t), fps: 15, ...(closed ? { earLeft: 0.18, earRight: 0.18, earMean: 0.18, eyeBlinkLeft: 0.6, eyeBlinkRight: 0.6 } : {}) });
  const hold = (ms, closed = false, pause = false) => {
    const end = t + ms;
    if (pause) { t += 280; step(closed); t += 66; }
    for (; t < end; t += 66) step(closed);
  };
  hold(4500);
  assert.equal(c.step.id, "rapidBlink");
  hold(1500, false, true);
  for (let i = 0; i < 3; i++) { hold(200, true); if (i === 1) { hold(140); hold(420, false, true); } else hold(330); }
  assert.equal(c.step.id, "confirmBlink");
});

test("after 20 s with nothing counted the step says so and points to Skip", () => {
  const c = new GuidedCalibration({ eyes: "reliable", lips: "none", head: "none" });
  let r;
  for (let t = 0; t < 4000 + 21000; t += 40) r = c.update(frame(t));
  assert.equal(c.step.id, "rapidBlink");
  assert.ok(r.stuck);
  assert.match(r.message, /skip/i);
});
