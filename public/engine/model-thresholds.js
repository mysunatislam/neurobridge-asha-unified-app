// One set of model confidence thresholds for every path that creates a
// MediaPipe landmarker.
//
// Before this file the thresholds lived in five places that disagreed:
// the vision worker, the main-thread fallback in perception.js (which set
// none at all, so it silently ran on MediaPipe's 0.5 defaults), the classic
// FaceSpeak landmarker in neuroface/src/vision.js, the FingerSpeak studio
// (public/neuroface/fingerspeak.html) and the legacy Everyday app
// (public/app/everyday/platform.js). The app therefore behaved differently
// depending on which path started: whether the workers loaded, or whether it
// fell back to the main thread.
//
// These values are the worker's existing values, which are the ones already
// running in the field. Nothing here raises a threshold; hand detection was
// lowered to 0.3 after the public-data validation (see below), and face/pose
// stay at 0.6.
//
// neuroface/src/vision.js is a classic script and cannot import a module, so
// it keeps its own copy of the same numbers; the values below are the
// reference and both must be changed together.
//
// The two remaining paths are deliberately NOT changed, and this file records
// why:
//
//   public/neuroface/fingerspeak.html  hands 0.3/0.3/0.5
//     The studio is where a patient trains their own hand. A missed hand
//     there means the patient cannot practise, so this path stays the most
//     permissive one in the product: the same 0.3 detection as below, with a
//     looser 0.5 tracking threshold.
//
//   public/app/everyday/platform.js    no thresholds set, so MediaPipe's 0.5
//     The retained Everyday companion app always uses this path, so it is
//     internally consistent; it is a separate product surface from the
//     dashboard, and raising its face threshold to 0.6 could stop a face
//     being detected in the Move and EyeSpeak modules of that app. It is
//     recorded here as a known difference rather than changed silently.

export const MODEL_THRESHOLDS = {
  face: {
    minFaceDetectionConfidence: 0.6,
    minFacePresenceConfidence: 0.6,
    minTrackingConfidence: 0.6,
  },
  // Hands: detection and presence at 0.3 rather than 0.55. On held-out public
  // hand photos the hand was found in 96.0% / 98.1% of them instead of
  // 94.3% / 95.7%, with wrong poses still under 1%
  // (docs/validation/PUBLIC_DATA_VALIDATION.md, 2026-12-07). Tracking stays 0.55.
  hand: {
    minHandDetectionConfidence: 0.3,
    minHandPresenceConfidence: 0.3,
    minTrackingConfidence: 0.55,
  },
  pose: {
    minPoseDetectionConfidence: 0.6,
    minTrackingConfidence: 0.6,
  },
};
