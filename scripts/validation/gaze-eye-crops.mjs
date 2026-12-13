// MPIIFaceGaze: the eye pictures EyeSpeak's gaze model reads, cut from each photo the way the camera
// engine cuts them from a video frame (public/engine/eye-crop.js: the same box around each eye,
// placed by its corners from the MediaPipe face points, sampled at 3x and averaged down).
//   node scripts/validation/gaze-eye-crops.mjs <workDir with gaze.jsonl> <MPIIFaceGaze Data dir>
// Needs sharp to decode the JPEGs (not a dependency of the app; SHARP_MODULE may point at it).
// Writes eye-crops.bin (uint8, per photo 2 x 16 x 10) and eye-crops.json into workDir.
import fs from "node:fs"; import path from "node:path"; import { createRequire } from "node:module";
import { REPO } from "./lib/asha.mjs";
const { EYE_CROP, eyeCropTransform, greyBoxAverage } = await import(new URL(`file:///${REPO.replace(/\\/g, "/")}/public/engine/eye-crop.js`).href);
const sharp = createRequire(import.meta.url)(process.env.SHARP_MODULE || "sharp");
const [workDir, imageRoot] = process.argv.slice(2);
if (!workDir || !imageRoot) throw Error("usage: gaze-eye-crops.mjs <workDir> <imageRoot>");
const recs = fs.readFileSync(path.join(workDir, "gaze.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((r) => r.face);
const W = EYE_CROP.width * EYE_CROP.supersample, H = EYE_CROP.height * EYE_CROP.supersample, per = 2 * EYE_CROP.width * EYE_CROP.height;
const out = Buffer.alloc(recs.length * per), ids = [];
for (const [k, r] of recs.entries()) {
  const { data, info } = await sharp(path.join(imageRoot, r.id)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const lm = r.lm.map(([x, y, z]) => ({ x, y, z }));
  for (let eye = 0; eye < 2; eye++) {
    const t = eyeCropTransform(lm, info.width, info.height, eye, W, H);
    // The canvas maps frame -> picture with t; here each picture pixel is read from the frame through
    // the inverse, with bilinear sampling, as drawImage does.
    const det = t.a * t.d - t.b * t.c, rgba = new Uint8ClampedArray(W * H * 4);
    for (let v = 0; v < H; v++) for (let u = 0; u < W; u++) {
      const du = u + 0.5 - t.e, dv = v + 0.5 - t.f;
      const x = Math.min(info.width - 1.001, Math.max(0, (t.d * du - t.c * dv) / det - 0.5)), y = Math.min(info.height - 1.001, Math.max(0, (-t.b * du + t.a * dv) / det - 0.5));
      const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0;
      for (let c = 0; c < 3; c++) {
        const p = (yy, xx) => data[(yy * info.width + xx) * 3 + c];
        rgba[(v * W + u) * 4 + c] = (p(y0, x0) * (1 - fx) + p(y0, x0 + 1) * fx) * (1 - fy) + (p(y0 + 1, x0) * (1 - fx) + p(y0 + 1, x0 + 1) * fx) * fy;
      }
      rgba[(v * W + u) * 4 + 3] = 255;
    }
    out.set(greyBoxAverage(rgba, W, H, EYE_CROP.supersample), k * per + eye * (per / 2));
  }
  ids.push(r.id);
  if ((k + 1) % 500 === 0) console.log(k + 1, "/", recs.length);
}
fs.writeFileSync(path.join(workDir, "eye-crops.bin"), out);
fs.writeFileSync(path.join(workDir, "eye-crops.json"), JSON.stringify({ crop: EYE_CROP, ids }));
console.log("eye pictures for", ids.length, "photos");
