// Small grey pictures of the two eyes, cut from the camera frame the face points came from, for
// EyeSpeak's gaze model (public/app/everyday/gaze-engine.js). Each eye is placed by its corners, so
// the picture follows the eye when the head moves, tilts or comes closer, and only the iris and lids
// move inside it. The pictures stay on the device like the frame itself: they are numbers handed to
// the gaze model in the same event as the face points, never stored or sent.
//
// Validated on MPIIFaceGaze with the app's calibration protocol (scripts/validation/eval-gaze-eyes.mjs,
// docs/validation/PUBLIC_DATA_VALIDATION.md): adding these pictures to each person's calibration
// cut the average error from 16.8% to 11.6% of the screen.

/** Pixels per eye, and the box around each eye in eye widths (corner to corner). */
export const EYE_CROP = { width: 16, height: 10, boxWidth: 1.7, boxHeight: 1.02, supersample: 3 };

// Corners of each eye, left to right in the camera image: the image-left eye, then the image-right one.
const CORNERS = [
  [33, 133],
  [362, 263],
];

/**
 * The canvas transform that draws the box around one eye onto a canvas `outWidth` x `outHeight`,
 * level and centred: setTransform(a, b, c, d, e, f) then drawImage(frame, 0, 0). Null when the eye's
 * corners are missing or too close together to place it.
 */
export function eyeCropTransform(landmarks, frameWidth, frameHeight, eye, outWidth, outHeight, crop = EYE_CROP) {
  const [ia, ib] = CORNERS[eye];
  const a = landmarks?.[ia], b = landmarks?.[ib];
  if (!a || !b || ![a.x, a.y, b.x, b.y].every(Number.isFinite)) return null;
  const ax = a.x * frameWidth, ay = a.y * frameHeight, bx = b.x * frameWidth, by = b.y * frameHeight;
  const width = Math.hypot(bx - ax, by - ay);
  if (!(width >= 4)) return null;
  const ux = (bx - ax) / width, uy = (by - ay) / width;
  const cx = (ax + bx) / 2, cy = (ay + by) / 2;
  const sx = outWidth / (crop.boxWidth * width), sy = outHeight / (crop.boxHeight * width);
  // Frame point p goes to (sx * (p - c) . u + outWidth / 2, sy * (p - c) . v + outHeight / 2), v = u turned 90 degrees.
  return {
    a: sx * ux,
    b: -sy * uy,
    c: sx * uy,
    d: sy * ux,
    e: outWidth / 2 - sx * (cx * ux + cy * uy),
    f: outHeight / 2 - sy * (-cx * uy + cy * ux),
  };
}

/** RGBA pixels `factor` times the target size -> grey values (0-255) at the target size, by box averaging. */
export function greyBoxAverage(rgba, width, height, factor) {
  const outWidth = Math.floor(width / factor), outHeight = Math.floor(height / factor);
  const out = new Uint8Array(outWidth * outHeight);
  for (let j = 0; j < outHeight; j++)
    for (let i = 0; i < outWidth; i++) {
      let sum = 0;
      for (let y = j * factor; y < (j + 1) * factor; y++)
        for (let x = i * factor; x < (i + 1) * factor; x++) {
          const k = (y * width + x) * 4;
          sum += 0.299 * rgba[k] + 0.587 * rgba[k + 1] + 0.114 * rgba[k + 2];
        }
      out[j * outWidth + i] = Math.round(sum / (factor * factor));
    }
  return out;
}

let canvas = null, context = null;
/**
 * Both eyes from `frame` (a video element or ImageBitmap the face points were found on).
 * Returns { width, height, pixels } with the image-left eye's rows first, then the other eye's,
 * or null when an eye cannot be placed or the canvas is unavailable.
 */
export function cropEyes(frame, landmarks, frameWidth, frameHeight, crop = EYE_CROP) {
  if (!frame || !(frameWidth > 0 && frameHeight > 0)) return null;
  const w = crop.width * crop.supersample, h = crop.height * crop.supersample;
  try {
    if (!context) {
      canvas = typeof OffscreenCanvas === "function" ? new OffscreenCanvas(w, h) : Object.assign(document.createElement("canvas"), { width: w, height: h });
      context = canvas.getContext("2d", { willReadFrequently: true });
    }
    if (!context) return null;
    const pixels = new Uint8Array(2 * crop.width * crop.height);
    for (let eye = 0; eye < 2; eye++) {
      const t = eyeCropTransform(landmarks, frameWidth, frameHeight, eye, w, h, crop);
      if (!t) return null;
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.fillStyle = "#808080";
      context.fillRect(0, 0, w, h);
      context.setTransform(t.a, t.b, t.c, t.d, t.e, t.f);
      context.drawImage(frame, 0, 0, frameWidth, frameHeight);
      pixels.set(greyBoxAverage(context.getImageData(0, 0, w, h).data, w, h, crop.supersample), eye * crop.width * crop.height);
    }
    context.setTransform(1, 0, 0, 1, 0, 0);
    return { width: crop.width, height: crop.height, pixels };
  } catch {
    return null;
  }
}
