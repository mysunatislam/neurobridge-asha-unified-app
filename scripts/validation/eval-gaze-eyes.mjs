// MPIIFaceGaze: EyeSpeak's gaze model with and without the eye pictures, through the app's own
// protocol and code (eval-gaze.mjs simulate: 9 targets x 8 photos to calibrate, 3 x 6 to check, every
// other photo scored). Run from the work dir after gaze-eye-crops.mjs:
//   node scripts/validation/eval-gaze-eyes.mjs
import fs from "node:fs"; import { gaze } from "./lib/asha.mjs"; import { people, simulate } from "./eval-gaze.mjs"; import { pct, quantile } from "./lib/stats.mjs";
const meta = JSON.parse(fs.readFileSync("eye-crops.json", "utf8")), bin = fs.readFileSync("eye-crops.bin");
const per = 2 * meta.crop.width * meta.crop.height, at = new Map(meta.ids.map((id, n) => [id, n]));
const P = people();
for (const rows of Object.values(P)) for (const s of rows) {
  const n = at.get(s.id);
  s.image = n === undefined ? null : gaze.eyeImageVector({ width: meta.crop.width, height: meta.crop.height, pixels: bin.subarray(n * per, (n + 1) * per) });
}
// "photo": calibration photos labelled with where the eyes really were (eval-gaze.mjs as before).
// "dot": labelled with the dot, as in the app, and the app's check picks pictures or features per person.
for (const [name, strip, labels] of [["features only, photo labels", true, "photo"], ["pictures, photo labels", false, "photo"], ["features only, dot labels", true, "dot"], ["pictures + check, dot labels", false, "dot"]]) {
  const all = [], tiles = {}, boards = {}, ud = [], lr = [], chose = {}; let refused = 0, fromEyes = 0;
  for (const [pid, rows] of Object.entries(P)) {
    const r = simulate(strip ? rows.map((s) => ({ ...s, image: null })) : rows, { labels });
    if (r.source) chose[r.source] = (chose[r.source] ?? 0) + 1;
    if (r.failed) { console.log(pid, "calibration failed:", r.failed); continue; }
    boards[pid] = r.board; all.push(...r.errs); refused += r.invalid; fromEyes += r.fromEyes ?? 0; ud.push(...r.ud); lr.push(...r.lr);
    for (const [k, v] of Object.entries(r.tiles)) { const T = (tiles[k] ??= { right: 0, wrong: 0 }); T.right += v.right; T.wrong += v.wrong; }
  }
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  console.log(`${name.padEnd(32)} error mean ${pct(mean(all))} median ${pct(quantile(all, 0.5))} p90 ${pct(quantile(all, 0.9))} (left-right ${pct(mean(lr))}, up-down ${pct(mean(ud))}) | right tile: halves ${pct(tiles[2].right / (tiles[2].right + tiles[2].wrong))}, 6 ${pct(tiles[6].right / (tiles[6].right + tiles[6].wrong))}, 9 ${pct(tiles[9].right / (tiles[9].right + tiles[9].wrong))} | refused ${refused}, from eye pictures ${fromEyes} of ${all.length} | boards ${JSON.stringify(boards)}${Object.keys(chose).length ? ` | check chose ${JSON.stringify(chose)}` : ""}`);
}
