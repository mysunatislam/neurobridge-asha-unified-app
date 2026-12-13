// EyeSpeak's eye pictures in a real browser. (1) The camera engine's cropEyes (public/engine/eye-crop.js)
// on a drawn face: each iris lands where it should in its picture, level when the head tilts, and
// moves with the gaze. (2) The dashboard calibration end to end with a simulated camera whose face
// points are noisy but whose frames are drawn faces: the pictures are cut by the real cropEyes from
// each drawn frame, the check keeps them (and says so), and the calibration is more accurate than
// the same eyes without them.
//   node tests/eye-pictures-browser.mjs   (needs the dev server, NEXT_TEST_URL, default http://127.0.0.1:4180)
// The faces are drawn, not filmed: this proves the software path, not accuracy on a real person.
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const base = (process.env.NEXT_TEST_URL || "http://127.0.0.1:4180").replace(/\/+$/, "");
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true, args: ["--no-sandbox", "--no-proxy-server"] });
const errors = [];

const fakePerception = `
export class Perception extends EventTarget {
  constructor() { super(); this.running = false; this.snapshot = {}; this.pulse = {}; this.module = ""; this.facing = "user"; window.__perception = this; }
  async start() { this.running = true; }
  stop() { this.running = false; }
  setCalibration() {}
  setActiveModule(name) { this.module = name; }
  setGazeCursor() {}
  setMoveTracking() {}
  async setFacingMode(f) { this.facing = f; return f; }
  resetFaceReference() {}
  resetVitalsBaseline() {}
  resetVitalsSession() {}
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, {detail})); }
}
`;

// Runs in the page: draws a face looking at `g` (screen fractions) on a 640 x 480 canvas, tilted by
// `tilt` radians, and returns the 478 face points that go with it. Looking toward the left of the
// screen moves the irises toward the right of the camera image, as with a front camera. As on a
// webcam, the iris is about 40% of the eye's width with a soft edge, and with `wobble` the eyes make
// the small movements they always make while resting on a dot.
const drawFaceSource = `
window.__drawFace = (ctx, g, tilt = 0, irisNoise = 0, wobble = 0) => {
  const W = 640, H = 480, cx = 320, cy = 220, gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
  const rot = (x, y) => ({ x: cx + (x - cx) * Math.cos(tilt) - (y - cy) * Math.sin(tilt), y: cy + (x - cx) * Math.sin(tilt) + (y - cy) * Math.cos(tilt) });
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "rgb(150,120,100)"; ctx.fillRect(0, 0, W, H);
  const face = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  const put = (i, p) => (face[i] = { x: p.x / W, y: p.y / H, z: 0 });
  const jx = gauss() * wobble, jy = gauss() * wobble;
  const eyes = [{ c: [262, 200], corners: [33, 133], lids: [159, 145], iris: 468, jx, jy }, { c: [378, 200], corners: [362, 263], lids: [386, 374], iris: 473, jx, jy }];
  for (const e of eyes) {
    const centre = rot(e.c[0], e.c[1]);
    ctx.setTransform(Math.cos(tilt), Math.sin(tilt), -Math.sin(tilt), Math.cos(tilt), centre.x, centre.y);
    ctx.fillStyle = "rgb(235,235,230)"; ctx.beginPath(); ctx.ellipse(0, 0, 22, 9, 0, 0, Math.PI * 2); ctx.fill();
    const ix = (0.5 - g.x - e.jx) * 24, iy = (g.y + e.jy - 0.5) * 12;
    ctx.save(); ctx.clip(); ctx.filter = "blur(1.5px)"; ctx.fillStyle = "rgb(60,40,30)"; ctx.beginPath(); ctx.arc(ix, iy, 9, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "rgb(10,10,10)"; ctx.beginPath(); ctx.arc(ix, iy, 3.5, 0, Math.PI * 2); ctx.fill(); ctx.filter = "none"; ctx.restore();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    put(e.corners[0], rot(e.c[0] - 22, e.c[1])); put(e.corners[1], rot(e.c[0] + 22, e.c[1]));
    put(e.lids[0], rot(e.c[0], e.c[1] - 9)); put(e.lids[1], rot(e.c[0], e.c[1] + 9));
    // The face model's iris points: right in a drawing, noisy on a weak webcam.
    const ip = rot(e.c[0] + ix + gauss() * irisNoise, e.c[1] + iy + gauss() * irisNoise);
    put(e.iris, ip);
    [[5, 0], [0, 5], [-5, 0], [0, -5]].forEach(([ox, oy], k) => put(e.iris + 1 + k, { x: ip.x + ox, y: ip.y + oy }));
  }
  put(1, rot(320, 270));
  return face;
};`;

async function setup(init = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: "block" });
  await context.route("**/engine/perception.js", (r) => r.fulfill({ contentType: "text/javascript", body: fakePerception }));
  await context.route("**/api/session**", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, events: [], status: null }) }));
  await context.addInitScript((init) => {
    Object.assign(window, init);
    window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
    Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { getVoices: () => [], cancel() {}, speak(u) { u.onend?.(); } } });
  }, init);
  await context.addInitScript({ content: drawFaceSource });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => errors.push(e.message));
  return { context, page };
}

// ---------- 1. The real cropEyes on a drawn face ----------
{
  const { context, page } = await setup();
  await page.goto(base + "/dashboard/patient/eyespeak");
  await page.getByRole("heading", { name: "EyeSpeak", level: 1 }).waitFor();
  const result = await page.evaluate(async () => {
    const { cropEyes, EYE_CROP } = await import("/engine/eye-crop.js");
    const canvas = Object.assign(document.createElement("canvas"), { width: 640, height: 480 });
    const ctx = canvas.getContext("2d");
    // Where the dark iris sits in each picture: the centroid of the dark pixels.
    const centroid = (pixels, eye) => {
      let sx = 0, sy = 0, s = 0;
      for (let j = 0; j < EYE_CROP.height; j++) for (let i = 0; i < EYE_CROP.width; i++) {
        const w = Math.max(0, 100 - pixels[eye * EYE_CROP.width * EYE_CROP.height + j * EYE_CROP.width + i]);
        sx += w * i; sy += w * j; s += w;
      }
      return { x: sx / s, y: sy / s };
    };
    const out = {};
    for (const tilt of [0, 0.25]) for (const [name, g] of Object.entries({ centre: { x: 0.5, y: 0.5 }, left: { x: 0.1, y: 0.5 }, right: { x: 0.9, y: 0.5 }, up: { x: 0.5, y: 0.1 }, down: { x: 0.5, y: 0.9 } })) {
      const face = window.__drawFace(ctx, g, tilt);
      const eyes = cropEyes(canvas, face, 640, 480);
      out[`${tilt}:${name}`] = eyes && [centroid(eyes.pixels, 0), centroid(eyes.pixels, 1)];
    }
    return { out, size: [EYE_CROP.width, EYE_CROP.height] };
  });
  const c = result.out;
  for (const tilt of [0, 0.25]) {
    for (const eye of [0, 1]) {
      const centre = c[`${tilt}:centre`][eye];
      assert.ok(Math.abs(centre.x - 7.5) < 0.8 && Math.abs(centre.y - 4.5) < 0.8, `iris centred in eye ${eye} at tilt ${tilt}: ${JSON.stringify(centre)}`);
      assert.ok(c[`${tilt}:left`][eye].x - c[`${tilt}:right`][eye].x > 1.5, `looking left moves the iris right in the picture (eye ${eye}, tilt ${tilt})`);
      assert.ok(c[`${tilt}:down`][eye].y - c[`${tilt}:up`][eye].y > 0.8, `looking down moves the iris down in the picture (eye ${eye}, tilt ${tilt})`);
      assert.ok(Math.abs(c[`${tilt}:left`][eye].y - centre.y) < 0.5, `a look to the side stays level when the head tilts (eye ${eye}, tilt ${tilt})`);
    }
  }
  console.log(`  cropEyes: ${result.size.join("x")} per eye; iris centred, level at a 0.25 rad tilt, follows the gaze (left-right ${(c["0:left"][0].x - c["0:right"][0].x).toFixed(1)} px, up-down ${(c["0:down"][0].y - c["0:up"][0].y).toFixed(1)} px)`);
  await context.close();
}

// ---------- 2. Dashboard calibration with and without the pictures ----------
// Runs in the page: every 33 ms, a drawn face looking at the calibration dot (or window.__look), its
// noisy face points, and, unless window.__noPictures, the pictures cut from that frame by cropEyes.
const cameraScript = async () => {
  const { cropEyes } = await import("/engine/eye-crop.js");
  const canvas = Object.assign(document.createElement("canvas"), { width: 640, height: 480 });
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  window.__look = { x: 0.5, y: 0.5 };
  const tick = () => {
    window.__camera = setTimeout(tick, 33);
    if (!window.__perception?.running) return;
    const dot = document.querySelector("[data-testid=gaze-target]");
    const g = dot ? { x: Number(dot.dataset.x), y: Number(dot.dataset.y) } : window.__look;
    const face = window.__drawFace(ctx, g, 0, window.__irisNoise, 0.01);
    const t = performance.now();
    window.__perception.emit("landmarks", { timestampMs: t, videoSize: { width: 640, height: 480 }, pose: null, poseAt: null, personCount: 0, face, faceAt: t, faceValid: true, eyes: window.__noPictures ? null : cropEyes(canvas, face, 640, 480), head: { yaw: 0, pitch: 0 }, blendshapes: {}, hands: [], handsAt: null, processingMs: 4, luma: 0.5, models: { pose: "slow", hands: "slow", face: "on" } });
  };
  tick();
};

async function calibrated(noPictures) {
  // Iris points that wander by 4 px on a face whose irises move at most 12 px: a weak webcam.
  const { context, page } = await setup({ __noPictures: noPictures, __irisNoise: 4 });
  await page.goto(base + "/dashboard/patient/eyespeak");
  await page.getByRole("heading", { name: "EyeSpeak", level: 1 }).waitFor();
  await page.getByRole("button", { name: "Start camera" }).first().click();
  await page.waitForFunction(() => window.__perception?.running);
  await page.evaluate(cameraScript);
  await page.getByTestId("eye-status").getByText("Both eyes and irises tracked").waitFor();
  await page.getByRole("button", { name: "Start calibration" }).click();
  await page.getByTestId("calibration").waitFor();
  await page.getByTestId("accuracy").waitFor({ timeout: 90000 });
  const mean = parseFloat(await page.getByTestId("mean-error").textContent());
  const board = await page.getByTestId("board-size").textContent();
  const source = await page.getByTestId("gaze-source").textContent();
  await context.close();
  return { mean, board, source };
}
const withPictures = await calibrated(false);
const without = await calibrated(true);
console.log(`  noisy iris points: with eye pictures mean ${withPictures.mean}% -> ${withPictures.board} (read from: ${withPictures.source}); without ${without.mean}% -> ${without.board} (${without.source})`);
assert.equal(withPictures.source, "Pictures of your eyes and the face points", "the check keeps the pictures, and says so");
assert.equal(without.source, "The face points");
assert.ok(withPictures.mean < without.mean * 0.85, "the pictures make the calibration more accurate");
assert.notEqual(withPictures.board, "Not reliable enough yet", "with pictures, a board");

assert.deepEqual(errors, [], "no page errors");
await browser.close();
console.log("Eye pictures browser: cropEyes places, levels and follows each iris; a calibration reading the pictures beats noisy iris points alone");
