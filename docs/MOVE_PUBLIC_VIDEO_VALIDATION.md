# Move rep counting: public-video validation (2026-11-19, updated 2026-11-20 and 2026-11-26)

A "virtual" check of ASHA Move's camera rep counters on public exercise video, before real volunteers. It is **not clinical validation**: the clips are young people training at speed, filmed by anyone, while ASHA is built for slower, guided movement with a set-up step. Results: `docs/validation/move-public-video-results.json`; scripts: `scripts/public-data-validation/move/`.

## Method

- **Ground truth:** Countix (DeepMind, CC BY 4.0), human-counted repetitions for Kinetics-700 clips. Clips from the Kinetics-700-2020 mirror (10 s each, YouTube-sourced; used for evaluation only, not redistributed).
- **Exercises used:** squat (90 clips), push-up (145, as a stand-in for ASHA's wall push-up: same elbow-angle signal), front raise (161, for ASHA's arm raise), lunge (152, through the squat counter). 645 clips in total, including 66 jumping-jack and sit-up clips used only to look for false counts.
- **Pipeline = the app's own:** the same MediaPipe Pose Landmarker Lite model file and options as the app (1 person, detection and tracking confidence 0.6), run on every clip at 15 frames per second, then the landmarks go through the app's real `src/features/move/detectors.js` in Node.
- **Tuning without peeking:** thresholds were searched on Countix *train* clips only, then checked once on the held-out Countix *validation* clips. Error = |counted − true| per clip; 95% CIs by bootstrap over clips.
- **"Body in view" subset:** clips where the app's own visibility check accepted at least 90% of frames, which is what ASHA's camera set-up step asks the person to achieve.

## What was wrong

1. **Standing never counted as "start".** The squat counter needed a knee angle of 160° to start. In 2D video a standing knee usually reads 150–165°, so many people never "started" and nothing was counted.
2. **Camera movement hid the hip drop.** Squats must also lower the hips. That was measured as the hip's position in the picture, so a hand-held or zooming camera moved the reference. It is now the hip's height above the ankle, which a moving camera doesn't change.
3. **Arm raises to the front look shorter from the front.** A forward raise to shoulder height reads about 60–80° in a front view, below the 75° target.

## Changes (detectors 1.1.0 → 1.2.0)

| Exercise | Before | After |
| --- | --- | --- |
| Squat | start 160°, target 110°, return 155°, hip drop 15% of leg (picture position) | start 145°, target 125°, return 140°, hip drop 5% of leg, measured above the ankle |
| Wall push-up | start 150°, target 115°, return 145° | start 135°, target 115°, return 130° |
| Arm raise | start 40°, target 75°, return 45° | start 40°, target 60°, return 45° |

Timing rules (hold, settle, 20 s maximum, gap reset) and the visibility threshold were **kept**: faster timing found a little more but began adding false counts.

## Results on held-out clips

Mean absolute count error per clip (95% CI), share exactly right, share within ±1 rep:

| Exercise (clips) | Subset | Before | After |
| --- | --- | --- | --- |
| Squat (24) | every clip | 2.00 (1.67–2.38), exact 4%, ±1 17% | **1.58** (1.21–2.08), exact 17%, ±1 42% |
| Squat (11) | body in view | 1.64 (1.18–2.09), exact 9%, ±1 36% | **0.82** (0.36–1.27), exact 36%, ±1 82% |
| Push-up → wall push-up (32) | every clip | 2.75 (1.97–3.50), ±1 44% | **2.34** (1.59–3.09), ±1 53% |
| Push-up → wall push-up (21) | body in view | 2.43 (1.57–3.38), ±1 57% | **1.90** (1.14–2.81), ±1 71% |
| Front raise → arm raise (39) | every clip | 1.77 (1.23–2.44), ±1 56% | **1.62** (1.10–2.28), ±1 62% |
| Front raise → arm raise (20) | body in view | 1.60 (0.80–2.70), ±1 65% | **1.35** (0.65–2.40), ±1 70% |
| Lunge → squat counter (37) | every clip | 2.59 (2.03–3.16), ±1 22% | **2.19** (1.70–2.70), ±1 32% |

On all 90 squat clips with the body in view (43), the squat error fell from 2.14 to 1.53 and clips counted as zero fell from 51% to 19%.

**The counters still undercount** (they count about half to three quarters of true reps on these clips) and **almost never overcount** the right exercise (0–1% of clips). For ASHA that's the safer side: a missed rep can be added with the manual +1 button, a phantom rep can't be trusted.

**False counts on other exercises** (reps counted per minute of video of a *different* exercise; before → after): squat counter on front raises 0.22 → 0.30, on push-ups 0.08 → 0.29, on sit-ups 0.19 → 0.94, on jumping jacks 0.55 → 1.09; arm-raise counter on squats 1.8 → 2.5, on lunges 1.6 → 2.1; wall push-up counter on squats 0.8 → 1.1, on front raises 5.3 → 6.5. In ASHA the person picks the exercise first, so these matter less, but the looser thresholds do trade some specificity for sensitivity.

## Robustness checks and a fix (2026-11-20, detectors 1.2.0 → 1.3.0)

The same held-out Countix validation clips, with the landmarks changed the way a real ASHA session could change them: front-camera mirror view, the same movement at half or a third of the speed (as an older person might move), a slower phone (7.5 instead of 15 frames per second), landmark noise of 0.5% and 1% of the frame, and 10% of frames where no person is found. Script: `scripts/public-data-validation/move/robust.mjs`; results: `docs/validation/move-robustness-results.json`.

**Problem found:** every single frame without a usable pose threw away the repetition in progress. With 1 frame in 10 missing, the counters counted nothing on 82–95% of clips.

**Fix:** a missed frame no longer resets the count. The counter still starts over by itself when the next good frame comes more than 0.7 s later, so a longer occlusion still drops the unfinished repetition (a unit test covers both).

Mean count error per clip, body in view (95% CI), before → after the fix:

| Condition | Squat (11 clips) | Wall push-up (21) | Arm raise (20) |
| --- | --- | --- | --- |
| As recorded | 0.82 → 0.82 | 1.90 → 1.90 | 1.35 → 1.35 |
| 10% of frames missing | 2.73 → **0.82** (0.36–1.27) | 3.57 → **2.05** (1.19–3.05) | 3.40 → **1.35** (0.65–2.40) |
| Clips counted as zero, 10% missing | 55% → 0% | 86% → 10% | 95% → 15% |

With the fix (body in view, error per clip):

| Condition | Squat | Wall push-up | Arm raise |
| --- | --- | --- | --- |
| As recorded | 0.82 | 1.90 | 1.35 |
| Mirror (front camera) | 0.82 | 1.90 | 1.35 |
| Half speed | 0.82 | 1.67 | 1.10 |
| A third of the speed | 0.82 | 1.62 (overcounts on 14% of clips) | 1.10 |
| 7.5 fps | 0.91 | 2.43 | 1.75 |
| Landmark noise 1% | 1.36 | 2.00 | 1.25 |
| 10% frames missing | 0.82 | 2.05 | 1.35 |

- **Mirror view and slow movement don't hurt**: counts are identical mirrored, and as good or better at half speed. Very slow wall push-ups start to overcount a little (14% of clips at a third of the speed).
- **Frame rate matters**: at 7.5 fps all three counters miss more reps, so ASHA should keep sampling pose at about 15 fps or more.
- On every held-out clip (not only body in view), the fix also helped as recorded, because Kinetics clips already have missed frames: arm raise 1.62 → 1.46, squat 1.58 → 1.54, lunge through the squat counter 2.19 → 2.14.
- **Trade-off:** false counts on a *different* exercise went up a little (for example the arm-raise counter on squat clips 2.5 → 3.3 per minute, the squat counter on push-ups 0.29 → 0.33). In ASHA the person picks the exercise first.
- All Move unit tests pass, including a new one for a missed frame. `tests/move-browser.mjs` timed out on the same Bangla-layout click as before this change (fixed 2026-11-26, below).

## Slow phones (2026-11-26, tracking 1.1.0)

The app asks for a body reading every 50 ms (20 a second) while an exercise needs pose. Because 7.5 readings a second lost reps above, the session now measures how many distinct body readings it actually got over the last 3 seconds (`poseRate()` in `src/features/move/tracking.js`). Below 12 a second, while the person is fully in view, it shows a calm notice in English or Bangla: "This phone is reading your movement slowly, so some reps may be missed. Close other apps or move slower." Counting keeps going and the status stays "ready"; nothing is blocked. Unit test: `tests/move-tracking.test.mjs`. The 12 a second line is between the tested 7.5 (hurts) and 20 (fine); it has not been tested on real phones yet.

`tests/move-browser.mjs` now passes end to end: the Next.js dev badge, which only exists in `next dev`, was covering the Bangla Start button on the phone layout, so the test hides it. Run it against `http://localhost:4180` (against `127.0.0.1` the dev page did not respond to taps in our runs).

## Limits, said plainly

- Kinetics clips are 10 s cuts, often starting mid-rep, filmed from the back or side, with feet or heads out of frame. About half of squat clips fail the app's own "whole body in view" check; ASHA's set-up step would ask the person to fix the camera first.
- Floor push-ups, gym front raises and lunges stand in for wall push-ups, arm raises and supported lunges. Chair squats, sit-to-stand, heel raises, glute bridges and the face and hand exercises have no public rep-count video here and are **not** validated by this run.
- Thresholds are camera-plane angles, not goniometer angles. Volunteers filmed with ASHA's own set-up, plus clinician-set ranges, are still needed.
- All 52 Move unit tests pass with the new values. `tests/move-browser.mjs` times out on one click in the Bangla phone layout (the Next.js dev badge covers the button); this also happens on the code before this change.

## Personal range (detectors 1.4.0, 2026-12-02)

What changed: when someone stops short of the demo target twice in about the same place, the target
moves to 85% of their typical reach, never below half the demo range and never for a clinician's own
limits. The person hears "I've matched the counting to how far you move" once. This is for people
with less movement than the demo values assume.

Checked on the same Countix clips, re-extracted (932 clips: 396 squat, push-up and front-raise clips
of the right exercise, 1,303 runs of a detector on a different exercise). Scripts:
`scripts/public-data-validation/move/personal.mjs` (setting search on train clips, report on held-out
validation clips) and `cur.mjs` (false counts with the shipped setting).

- **No measurable change on gym video, as expected.** Healthy people in these clips do full
  repetitions, so the range adapted on only 21 of 396 right-exercise clips. Held-out error with it on
  versus off: squat 1.54 vs 1.54, wall push-up 2.34 vs 2.34, arm raise 1.44 vs 1.46, lunge through the
  squat counter 2.11 vs 2.14. The best setting on the training clips (adapt after one partial, 75% of
  reach) gained only 0.14 reps summed over four exercises, so the more cautious setting was kept.
- **Cost:** on clips of a different exercise, false repetitions rose from 499 to 512 (2.6%), because
  the easier target sometimes fits an unrelated movement. These cross-exercise counts were already
  high before this change (270 of 1,303 runs count something); in the app the person chooses the
  exercise, so this is the case of moving differently from the one chosen.
- **What public video can't show:** whether people with limited movement get counted correctly. That
  needs the pilot. With the pilot log on, every set records camera reps, manual +1 taps, partials and
  the personal target, which is exactly that comparison.
