// FaceSpeak guided calibration on /dashboard/patient/calibration, end to end in the app: every step
// is spoken and shown, finishes only from live movement samples, and the signals it learned are
// saved and listed. Skipping turns nothing on, Stop keeps the saved calibration, and a hidden tab
// stops the run.
//   node tests/facespeak-calibration-browser.mjs   (needs the dev server, NEXT_TEST_URL, default http://127.0.0.1:4180)
// The camera is a fake engine that emits the engine's "frame" snapshots at 30 fps. Their raw
// features follow the step on screen (relaxed face, quick blinks, longer blinks, smile, pucker,
// nod, turns), and the real calibration (public/engine/calibration.js with the classic engine
// scripts) decides when each step is done. It proves the app path, not detection on a real face.
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
// The base is joined with a path, so a trailing slash in the environment
// variable must not produce a doubled one.
const base = (process.env.NEXT_TEST_URL || "http://127.0.0.1:4180").replace(/\/+$/, "");
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true, args: ["--no-sandbox", "--no-proxy-server"] });
const errors = [];

const fakePerception = `
export class Perception extends EventTarget {
  constructor() { super(); this.running = false; this.snapshot = {}; this.pulse = {}; this.calibration = null; this.resets = 0; window.__perception = this; }
  async start() { this.running = true; }
  stop() { this.running = false; }
  setCalibration(baseline, enabled) { this.calibration = { baseline, enabled }; }
  setActiveModule(name) { this.module = name; }
  setGazeCursor() {}
  setMoveTracking() {}
  async setFacingMode(f) { return f; }
  resetFaceReference() { this.resets++; }
  resetVitalsBaseline() {}
  resetVitalsSession() {}
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, {detail})); }
}
`;

/** Runs in the page: a face that does what the step on screen asks, 30 frames a second. */
const faceScript = () => {
  const rest = () => ({
    facePresent: true, faceQuality: 0.95, poseValid: true, blendshapesValid: true, faceSize: 0.4, inFrame: true,
    centerX: 0.5, centerY: 0.5, brightness: 130, fps: 30, poseSpeed: 0,
    earLeft: 0.3, earRight: 0.3, earMean: 0.3, eyeBlinkLeft: 0.02, eyeBlinkRight: 0.02,
    mouthSmileLeft: 0.02, mouthSmileRight: 0.02, cheekSquintLeft: 0, cheekSquintRight: 0, mouthPucker: 0.02, jawOpen: 0.02, mouthClose: 0.9,
    yaw: 0, pitch: 0, roll: 0, mouthCornerLeftX: 0.2, mouthCornerRightX: -0.2, mouthCornerLeftY: 0, mouthCornerRightY: 0,
    mouthWidth: 0.4, browGap: 0.2, lipDeviation: 0,
  });
  const closed = { earLeft: 0.17, earRight: 0.17, earMean: 0.17, eyeBlinkLeft: 0.7, eyeBlinkRight: 0.7 };
  // Rises smoothly to a peak over the first 30% of `p`, holds, and returns over the last 30%.
  const bump = (p) => (p < 0.3 ? Math.sin(((p / 0.3) * Math.PI) / 2) : p < 0.7 ? 1 : Math.cos((((p - 0.7) / 0.3) * Math.PI) / 2));
  // [text on screen, cycle length in ms, what the face does at time `ms` into the cycle]
  const actions = [
    ["Blink three times quickly", 1700, (ms) => (ms % 400 < 150 && ms < 1200 ? closed : {})],
    ["separate yes response", 1500, (ms) => (ms < 600 ? closed : {})],
    ["Smile comfortably", 2200, (ms) => {
      const b = ms < 1500 ? bump(ms / 1500) : 0, s = 0.02 + 0.6 * b;
      return { mouthSmileLeft: s, mouthSmileRight: s, cheekSquintLeft: 0.4 * s, cheekSquintRight: 0.4 * s, mouthCornerLeftX: 0.2 + 0.03 * b, mouthCornerRightX: -0.2 - 0.03 * b };
    }],
    ["Pucker your lips", 1900, (ms) => ({ mouthPucker: 0.02 + 0.6 * (ms < 1200 ? bump(ms / 1200) : 0) })],
    ["Gently nod", 1900, (ms) => ({ pitch: 15 * (ms < 1200 ? bump(ms / 1200) : 0) })],
    ["Turn gently to your left", 2200, (ms) => ({ yaw: -25 * (ms < 1500 ? bump(ms / 1500) : 0) })],
    ["Turn gently to your right", 2200, (ms) => ({ yaw: 25 * (ms < 1500 ? bump(ms / 1500) : 0) })],
  ];
  let current = null, since = 0;
  clearInterval(window.__frames);
  window.__frames = setInterval(() => {
    if (!window.__perception?.running) return;
    const t = performance.now();
    const label = document.querySelector("[data-testid=calibration-step]")?.textContent || "";
    const action = actions.find(([text]) => label.includes(text)) || null;
    if (action !== current) (current = action), (since = t);
    const raw = { ...rest(), timestamp: t, ...(action && !window.__still ? action[2]((t - since) % action[1]) : {}) };
    window.__perception.emit("frame", { t, raw, face: {}, blinks: 0, latency: 30, analysis: { valid: true, ready: true, au: { values: {} }, head: { yaw: raw.yaw, pitch: raw.pitch, roll: 0 }, smile: { intensity: 0, symmetry: 100 }, eye: {}, lip: {} } });
  }, 33);
};

async function setup(viewport = { width: 1280, height: 900 }) {
  const context = await browser.newContext({ viewport, serviceWorkers: "block" });
  await context.route("**/engine/perception.js", (r) => r.fulfill({ contentType: "text/javascript", body: fakePerception }));
  await context.route("**/api/session**", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, events: [], status: null }) }));
  await context.addInitScript(() => {
    window.__utterances = [];
    window.SpeechSynthesisUtterance = class {
      constructor(text) {
        this.text = text;
      }
    };
    Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { getVoices: () => [], cancel() {}, speak(u) { window.__utterances.push(u.text); u.onend?.(); } } });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => errors.push(e.message));
  return { context, page };
}

const STEPS = ["Relax your face", "Blink three times quickly", "separate yes response", "Smile comfortably", "Pucker your lips", "Gently nod", "Turn gently to your left", "Turn gently to your right"];
const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("asha_live_calibration_local-demo") || "null"));

{
  const { context, page } = await setup();
  await page.goto(base + "/dashboard/patient/calibration");
  await page.getByRole("heading", { name: "Calibration", level: 1 }).waitFor();
  await page.getByText("No signals yet.", { exact: false }).waitFor();

  // 1. A full run: each step finishes from movement, in order, and the result is saved.
  const started = Date.now();
  await page.getByRole("button", { name: "Start calibration" }).click();
  await page.waitForFunction(() => window.__perception?.running);
  await page.getByText("Step 1 of 8", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.__perception.resets), 1, "the face reference is relearned for a new calibration");
  await page.evaluate(faceScript);
  const times = [];
  for (const [i, text] of STEPS.entries()) {
    await page.getByText(`Step ${i + 1} of ${STEPS.length}`, { exact: true }).waitFor({ timeout: 30000 });
    assert.ok((await page.getByTestId("calibration-step").textContent()).includes(text), `step ${i + 1} asks: ${text}`);
    times.push(((Date.now() - started) / 1000).toFixed(1));
  }
  await page.getByText("Saved. 7 signals turned on.").waitFor({ timeout: 30000 });
  const total = ((Date.now() - started) / 1000).toFixed(1);
  const trained = await saved(page);
  assert.deepEqual(trained.enabled, ["RAPID_BLINK_REQUEST", "BLINK_CONFIRM", "SMILE_COMPLETED", "PUCKER_COMPLETED", "NOD_COMPLETED", "LEFT_TURN_COMPLETED", "RIGHT_TURN_COMPLETED"]);
  assert.equal(trained.baseline.calibrated, true);
  assert.ok(trained.baseline.blinkIntent, "the quick and the longer blinks were learned apart");
  const engine = await page.evaluate(() => window.__perception.calibration);
  assert.deepEqual(engine.enabled, trained.enabled, "the running engine uses the new calibration at once");
  for (const name of ["Triple blink — ask for attention", "Long blink — yes", "Smile", "Lip pucker", "Nod", "Turn left", "Turn right"])
    await page.getByRole("listitem").filter({ hasText: name }).waitFor();
  const spoken = await page.evaluate(() => window.__utterances);
  for (const text of STEPS) assert.ok(spoken.some((u) => u.includes(text)), `spoken: ${text}`);
  assert.ok(spoken.includes("Calibration saved."), "the save is spoken");
  console.log(`  full calibration: steps started at ${times.join(", ")} s, saved after ${total} s with 7 signals`);

  // 2. Calibrating again: a still face never finishes a movement, and Skip turns nothing on.
  await page.evaluate(() => (window.__still = true));
  await page.getByRole("button", { name: "Calibrate again" }).click();
  await page.getByText("Step 2 of 8", { exact: true }).waitFor({ timeout: 15000 });
  await page.waitForTimeout(2500);
  assert.equal(await page.getByText("Step 2 of 8", { exact: true }).count(), 1, "a still face does not pass the blink step");
  await page.getByRole("button", { name: "Skip this movement" }).click(); // skips both blink steps
  await page.getByText("Step 4 of 8", { exact: true }).waitFor();
  for (let n = 4; n <= 8; n++) {
    await page.getByText(`Step ${n} of 8`, { exact: true }).waitFor();
    await page.waitForTimeout(400);
    await page.getByRole("button", { name: "Skip this movement" }).click();
  }
  await page.getByText("Saved. 0 signals turned on.").waitFor();
  assert.deepEqual((await saved(page)).enabled, [], "skipped movements are not turned on");
  await page.getByText("No signals yet.", { exact: false }).waitFor();
  console.log("  still face: no movement step passed by itself; skipping every movement saved 0 signals");

  // 3. Stop part-way keeps what was saved, and a hidden tab stops a run.
  await page.evaluate(() => (window.__still = false));
  await page.getByRole("button", { name: "Calibrate again" }).click();
  await page.getByText("Step 1 of 8", { exact: true }).waitFor();
  await page.locator("#dashboard-main").getByRole("button", { name: "Stop", exact: true }).click();
  await page.getByRole("button", { name: "Calibrate again" }).waitFor();
  assert.deepEqual((await saved(page)).enabled, [], "Stop does not overwrite the saved calibration");
  await page.getByRole("button", { name: "Calibrate again" }).click();
  await page.getByText("Step 1 of 8", { exact: true }).waitFor();
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.getByRole("button", { name: "Calibrate again" }).waitFor();
  console.log("  Stop and a hidden tab both end the run without saving");

  await page.getByRole("button", { name: "Clear calibration" }).click();
  assert.equal(await saved(page), null);
  await page.getByText("No signals yet.", { exact: false }).waitFor();
  await context.close();
}

// 4. Phone width: the step panel fits without sideways scrolling.
{
  const { context, page } = await setup({ width: 390, height: 844 });
  await page.goto(base + "/dashboard/patient/calibration");
  await page.getByRole("button", { name: "Start calibration" }).click();
  await page.waitForFunction(() => window.__perception?.running);
  await page.getByText("Step 1 of 8", { exact: true }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "no sideways scroll on a phone");
  await page.locator("#dashboard-main").getByRole("button", { name: "Stop", exact: true }).click();
  await context.close();
}

await browser.close();
assert.deepEqual(errors, []);
console.log("FaceSpeak calibration browser: all 8 steps from live movement, saved and used by the engine, still face and Skip enable nothing, Stop and hidden tab end the run, phone layout passed");
