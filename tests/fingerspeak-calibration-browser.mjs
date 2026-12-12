// FingerSpeak personal calibration in the app, end to end: the guided calibration in the studio
// (/dashboard/patient/fingerspeak) records 8 reps of each gesture from the shared camera, the
// personal model trains in the browser, and in speak mode a held gesture proposes its phrase to
// the patient, while resting hands propose nothing.
//   node tests/fingerspeak-calibration-browser.mjs   (needs the dev server, NEXT_TEST_URL, default http://127.0.0.1:4180)
// The camera is a fake engine that emits the engine's "handframe" events at 25 fps with 21 hand
// points shaped like the gesture the studio is asking for (resting hand, fist nodding, index
// wagging, two fingers, waving palm). It proves the app path and the training, not recognition
// of a real person's hands.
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
  constructor() { super(); this.running = false; this.snapshot = {}; this.pulse = {}; window.__perception = this; }
  async start() {
    const c = document.createElement("canvas"); c.width = 64; c.height = 48;
    const g = c.getContext("2d"); g.fillStyle = "#567"; g.fillRect(0, 0, 64, 48);
    this.stream = c.captureStream(10);
    this.running = true;
  }
  stop() { this.running = false; for (const t of this.stream?.getTracks() || []) t.stop(); }
  setCalibration() {}
  setActiveModule(name) { this.module = name; }
  setGazeCursor() {}
  setMoveTracking() {}
  async setFacingMode(f) { return f; }
  resetFaceReference() {}
  resetVitalsBaseline() {}
  resetVitalsSession() {}
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, {detail})); }
}
`;

/** Runs in the page: one right hand doing the gesture the studio asks for (or window.__gesture). */
const handsScript = () => {
  const NAMES = ["Rest", "Yes", "No", "Water", "Nurse"];
  // How far each finger (thumb, index, middle, ring, pinky) is straightened, 0 = curled into the palm.
  const SHAPES = { Rest: [0.6, 0.55, 0.55, 0.55, 0.55], Yes: [0, 0, 0, 0, 0], No: [0, 1, 0, 0, 0], Water: [0, 1, 1, 0, 0], Nurse: [1, 1, 1, 1, 1] };
  const BASES = [[-0.035, -0.02], [-0.03, -0.1], [-0.005, -0.11], [0.02, -0.1], [0.042, -0.085]];
  const LENGTHS = [[0.03, 0.03, 0.025], [0.04, 0.025, 0.02], [0.045, 0.028, 0.022], [0.042, 0.026, 0.02], [0.033, 0.02, 0.018]];
  const noise = () => (Math.random() - 0.5) * 0.003;
  const hand = (name, t, jitter) => {
    const ext = SHAPES[name];
    let dx = 0, dy = 0, rot = 0;
    if (name === "Rest") dy = 0.06 + 0.005 * Math.sin(t / 900);
    if (name === "Yes") dy = 0.035 * Math.sin(t / 140);
    if (name === "No") rot = 0.35 * Math.sin(t / 120);
    if (name === "Nurse") dx = 0.05 * Math.sin(t / 110);
    const cx = 0.5 + dx + jitter.x, cy = 0.68 + dy + jitter.y, s = jitter.s;
    // MediaPipe order: wrist, then 4 points per finger (thumb, index, middle, ring, pinky) = 21.
    const pts = [[0, 0, 0]];
    BASES.forEach(([bx, by], f) => {
      // The thumb points out to the side; the fingers point up. Curling folds toward the camera.
      const out = f === 0 ? [-0.7, -0.7] : [0, -1];
      let p = [bx, by, 0], a = 0;
      pts.push([...p]);
      for (const len of LENGTHS[f]) {
        a += (1 - ext[f]) * 1.3;
        p = [p[0] + out[0] * len * Math.cos(a), p[1] + out[1] * len * Math.cos(a), p[2] - len * Math.sin(a)];
        pts.push([...p]);
      }
    });
    return pts.map(([x, y, z]) => {
      const rx = x * Math.cos(rot) - y * Math.sin(rot), ry = x * Math.sin(rot) + y * Math.cos(rot);
      return { x: cx + s * rx + noise(), y: cy + s * ry + noise(), z: s * z + noise() };
    });
  };
  let last = "Rest", jitter = { x: 0, y: 0, s: 1 }, rep = "";
  clearInterval(window.__hands);
  window.__hands = setInterval(() => {
    const p = window.__perception;
    if (!p?.running) return;
    const doc = document.querySelector('iframe[title="FingerSpeak gesture studio"]')?.contentDocument;
    const wizard = doc?.getElementById("wizardOverlay")?.style.display === "flex";
    let name = window.__gesture || "Rest";
    if (wizard) {
      const title = doc.getElementById("wizardTitle").textContent;
      const found = NAMES.find((n) => title.startsWith(`Get ready: ${n}`) || title.startsWith(`${n} — capturing`));
      name = found || last;
      // Each rep is held a little differently, as a person's would be.
      const now = `${name} ${doc.getElementById("wizardSub").textContent}`;
      if (now !== rep) (rep = now), (jitter = { x: (Math.random() - 0.5) * 0.04, y: (Math.random() - 0.5) * 0.04, s: 0.93 + Math.random() * 0.14 });
    }
    last = name;
    if (window.__noHand) return p.emit("handframe", { result: { landmarks: [], handedness: [] }, t: performance.now() });
    const t = performance.now();
    p.emit("handframe", { result: { landmarks: [hand(name, t, jitter)], handedness: [[{ categoryName: "Right", score: 0.97 }]] }, t });
  }, 40);
};

const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
await context.route("**/engine/perception.js", (r) => r.fulfill({ contentType: "text/javascript", body: fakePerception }));
await context.route("**/api/session**", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, events: [], status: null }) }));
await context.addInitScript(() => {
  window.SpeechSynthesisUtterance = class {
    constructor(text) {
      this.text = text;
    }
  };
  Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { getVoices: () => [], cancel() {}, speak(u) { u.onend?.(); } } });
  window.alert = (m) => (window.__alerts = [...(window.__alerts || []), String(m)]);
});
const page = await context.newPage();
page.setDefaultTimeout(20000);
page.on("pageerror", (e) => errors.push(e.message));
await page.goto(base + "/dashboard/patient/fingerspeak");
await page.getByRole("heading", { name: "FingerSpeak", level: 1 }).waitFor();
const studio = page.frameLocator('iframe[title="FingerSpeak gesture studio"]');
await studio.locator("#wizardStartBtn").waitFor({ state: "attached" });
await page.getByRole("button", { name: "Start camera" }).first().click();
await page.waitForFunction(() => window.__perception?.running);
await page.evaluate(handsScript);

// 1. Guided calibration: 8 reps of each of the 5 gestures, each from a fresh tracking window.
await studio.locator("#wizardStartBtn:not([disabled])").waitFor();
const started = Date.now();
await studio.locator("#wizardStartBtn").click();
await studio.locator("#wizardOverlay").waitFor({ state: "visible" });
await studio.locator("#wizardOverlay").waitFor({ state: "hidden", timeout: 400000 });
const calibrated = ((Date.now() - started) / 1000).toFixed(0);
const counts = await studio.locator("#gestureList").evaluate(() => {
  const note = document.getElementById("sessionNote").textContent;
  return { note, train: !document.getElementById("trainBtn").disabled };
});
assert.equal(counts.train, true, "every gesture has enough samples to train");
assert.match(counts.note, /\b40 total samples/);
assert.deepEqual(await page.evaluate(() => window.__alerts || []), []);
console.log(`  guided calibration: 5 gestures x 8 reps recorded in ${calibrated} s (${counts.note})`);

// 2. The personal model trains in the browser.
const trainStarted = Date.now();
await studio.locator("#trainBtn").click();
await studio.locator("#trainStatus").getByText("Switch to \"Speak mode\"", { exact: false }).waitFor({ timeout: 600000 });
const summary = await studio.locator("#trainStatus").textContent();
console.log(`  trained in ${((Date.now() - trainStarted) / 1000).toFixed(0)} s: ${summary.trim()}`);

// 3. Speak mode: resting proposes nothing; holding "Water" proposes its phrase to the patient.
await studio.locator('[data-tab="speak"]').click();
await studio.locator("#liveToggle:not([disabled])").click();
await page.evaluate(() => (window.__gesture = "Rest"));
await page.waitForTimeout(3000);
assert.equal(await page.getByText("I need water, please.").count(), 0, "a resting hand proposes nothing");
await page.evaluate(() => (window.__gesture = "Water"));
await page.getByText("I need water, please.").first().waitFor({ timeout: 15000 });
console.log("  speak mode: rest proposed nothing; a held Water gesture proposed “I need water, please.” for the patient to confirm");

await context.close();
await browser.close();
assert.deepEqual(errors, []);
console.log("FingerSpeak calibration browser: guided calibration from the shared camera, in-browser training, and a trained gesture proposing its phrase passed");
