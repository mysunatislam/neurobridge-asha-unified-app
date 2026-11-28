// End-to-end camera check of the Breathing page with the real pose/face models. Chromium's fake
// camera plays a .y4m video: build one with scripts/breathing-validation/make-video.py (a public
// portrait whose chest moves with a real BIDMC breathing recording). Skips without a video.
//
//   BREATHING_VIDEO=/path/video.y4m REF_RATE=17.7 node tests/breathing-camera-browser.mjs
// Optional: SECONDS (default 75), PAUSE_AT (seconds into the video where a 25 s pause starts),
// SHOT (screenshot path).
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

const video = process.env.BREATHING_VIDEO;
if (!video || !existsSync(video)) {
  console.log("skip: set BREATHING_VIDEO to a .y4m file");
  process.exit(0);
}
const base = process.env.NEXT_TEST_URL || "http://localhost:4180";
const seconds = Number(process.env.SECONDS || 75);
const ref = process.env.REF_RATE ? Number(process.env.REF_RATE) : null;
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || undefined,
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${video}`],
});
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ["camera"] });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
try {
  await page.goto(base + "/dashboard/patient/breathing");
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  await page.getByRole("heading", { name: "Breathing", exact: true }).waitFor();
  await page.getByRole("button", { name: "Start camera" }).first().click();
  const readings = [];
  const t0 = Date.now();
  while (Date.now() - t0 < seconds * 1000) {
    await page.waitForTimeout(1000);
    const text = await page.locator("main section").first().innerText();
    const m = text.match(/Breathing rate\s*\n?\s*(\d+|—)/);
    const status = (await page.locator("main section").first().locator("span.rounded-full").innerText().catch(() => "")).trim();
    readings.push({ s: Math.round((Date.now() - t0) / 1000), rate: m && m[1] !== "—" ? Number(m[1]) : null, status, alert: await page.getByText("Breathing alert", { exact: true }).count() });
  }
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
  const got = readings.filter((r) => r.rate != null);
  console.log(JSON.stringify({ readings: readings.filter((_, i) => i % 5 === 4) }));
  const after = got.filter((r) => r.s >= 35);
  const med = after.length ? after.map((r) => r.rate).sort((a, b) => a - b)[after.length >> 1] : null;
  console.log(JSON.stringify({ ref, medianRate: med, readingShare: +(got.length / readings.length).toFixed(2), alerts: readings.filter((r) => r.alert).length }));
  assert.ok(got.length > 0, "no breathing rate was shown");
  if (ref != null && !process.env.PAUSE_AT) assert.ok(Math.abs(med - ref) <= 3, `median ${med} vs reference ${ref}`);
  if (process.env.PAUSE_AT) assert.ok(readings.some((r) => r.alert), "pause alert never shown");
  assert.deepEqual(errors, []);
  console.log("breathing camera browser: ok");
} finally {
  await browser.close();
}
