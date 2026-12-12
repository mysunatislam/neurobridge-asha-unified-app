// Replays one video's face landmarks (run.mjs "face video" output, 30 fps) through Asha's guided
// calibration at several camera speeds, with the short frame pauses browsers have on ordinary
// computers, and prints when each step finished.
//   node scripts/validation/calibration-replay.mjs <landmarks.jsonl>
// 2026-12-07: an Eyeblink8 webcam clip edited to hold 8 quick triple blinks and 8 long blinks.
// The "blink three times quickly" step finished in 9 of the 18 runs before the fix (none with 12% or
// more of frames late) and in 15 of 18 after it.
import fs from "node:fs"; import vm from "node:vm"; import path from "node:path"; import { fileURLToPath } from "node:url";
const R = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const A = await import(path.join(R, "scripts/validation/lib/asha.mjs"));
for (const n of ["engine", "calibration"]) vm.runInThisContext(fs.readFileSync(path.join(R, `public/neuroface/src/${n}.js`), "utf8"));
const { GuidedCalibration } = await import(path.join(R, "public/engine/calibration.js"));
const recs = fs.readFileSync(process.argv[2], "utf8").trim().split("\n").map((l) => JSON.parse(l));
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
for (const [base, late] of [[33, 0], [50, 0.05], [66, 0.05], [66, 0.12], [80, 0.1], [100, 0.15]]) {
  for (const s of [1, 2, 3]) {
    seed = s * 977; const ex = A.newExtractor();
    const g = new GuidedCalibration({ eyes: "reliable", lips: "full", head: "full" });
    const log = []; let last = -1; let t = 0;
    while (t < (recs.length * 1000) / 30) {
      const f = A.features(recs[Math.floor((t * 30) / 1000)], t, ex); f.timestamp = t;
      if (!Number.isFinite(f.brightness)) f.brightness = 110; // the offline extractor has no light reading
      g.update(f);
      if (g.index !== last) { log.push(`${(t / 1000).toFixed(1)}s ${g.step?.id ?? "done"}`); last = g.index; }
      t += base * (0.85 + 0.3 * rnd()) + (rnd() < late ? 150 + 150 * rnd() : 0);
    }
    console.log(`${Math.round(1000 / base)} fps, ${late * 100}% late, run ${s}: ${log.join(" -> ")}`);
  }
}
