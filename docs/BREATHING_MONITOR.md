# Breathing monitor

Contactless breathing rate with caregiver alerts, at `/dashboard/patient/breathing` (Wellbeing → Breathing). An estimate for awareness, not a medical device.

## What it does

- **Camera source** (`src/features/breathing/sources.ts`, `CameraBreathingSource`). Uses the shared camera stream; no second camera and nothing is uploaded. The pose model's shoulder points place a box over the shoulders and upper chest (the face is the fallback when shoulders aren't visible). About 16 times a second the box is cropped to 48 columns, each row's mean brightness forms a profile, and the shift of that profile from the last frame (`profileShift`, sub-row precision) is the up-and-down movement. Shifts are summed into a displacement signal.
- **Movement.** A jump of more than 2.5 rows in one frame, a large shift of the box, arms or head moving more than 12% of shoulder width, or more than 3% of a 64×48 thumbnail changing in a second all count as body movement. Movement pauses the reading (and for 3 s after) and resets the stillness timer.
- **Monitor** (`src/features/breathing/engine.js`, `BreathingMonitor`, plain JS). Resamples to 10 Hz, zero-phase band-pass 0.1–1.0 Hz (6–60 breaths/min). Rate over the last 30 s, first after 15 s of stillness: the spectral peak and a peak count (hysteresis peak picker) must agree within 20%, or the spectrum must be clearly concentrated; otherwise it says "No clear breathing rhythm" instead of guessing.
- **Alerts** (defaults, editable on the page):
  - Slow: ≤ 8/min for a full minute. Fast: ≥ 25/min for a full minute. These are the NEWS2 red-band limits; 12–20 is shown as the usual adult resting range.
  - Pause: no clear breathing movement for 20 s, judged two ways: no breath at least 45% the height of a usual breath, or the breathing size (8 s RMS) below 40% of usual. Needs a learned "usual breath" first and 20 s of stillness, so it can't fire while moving or before a reference exists.
  - Stillness: no body movement for 120 minutes (two-hourly repositioning guidance).
  - Each alert is sent once when it starts and again at most every 10 minutes while it lasts.
- **Caregiver path.** Alerts go through the existing request channel as kind `breathing` or `stillness`, source `monitor`, already confirmed (the patient may not be able to confirm). They appear under "Needs your response" with the push title "Asha · breathing monitor alert". The heartbeat carries the current rate, shown as "Breathing estimate" on the caregiver's live status. Without a linked caregiver the alert shows on the patient's screen only, and the page says so.
- Monitoring runs only while the Breathing page is open and visible.

## Room sensor adapter (planned hardware)

Any source implementing `BreathingSource` feeds the same monitor, alerts and caregiver path. `RoomSensorSource` is the adapter for an ESP32 by the bed reading Wi-Fi channel state information (CSI). The board does the CSI processing and streams one JSON message per sample (10–20 Hz) over a local WebSocket:

```json
{ "breath": 0.42, "motion": 0.03, "present": true }
```

- `breath`: breathing displacement in any unit (e.g. the band-passed CSI phase or amplitude component).
- `motion`: 0–1 body-movement score; above 0.2 counts as movement.
- `present`: someone is in the sensing zone (default true).

Malformed messages are dropped. Raw CSI never leaves the board. On the page: Room sensor (planned) → enter `ws://…` → Connect. No hardware is shipped or tested yet.

## Validation

### 1. Monitor logic on real human breathing: BIDMC (public)

`scripts/breathing-validation/bidmc.mjs`, results in `docs/validation/breathing-bidmc.json`.
BIDMC PPG and Respiration Dataset (PhysioNet, ODC-BY 1.0): 53 adult ICU patients, 8 minutes each, impedance breathing signal, every breath marked by two annotators. The signal was resampled to 15 Hz (camera rate), fed to `BreathingMonitor` exactly as the app does, and compared with annotator 1's breath count over the same 30 s window, every 0.5 s (424 minutes in total).

| Condition | Rate error (median / mean / p90, breaths/min) | Within 2/min | Rate shown | False alerts | 25 s pauses caught |
|---|---|---|---|---|---|
| Clean signal | 0.35 / 1.75 / 3.3 | 86.8% | 93.5% | 1 in 7 h (0.14/h) | 159/159 (100%) |
| Camera-like noise (0.3 × signal SD + drift) | 0.36 / 1.81 / 4.0 | 86.5% | 92.4% | 0.14/h | 126/159 (79%) |
| Heavy noise (0.6 × SD) | 0.39 / 2.13 / 6.8 | 84.0% | 90.9% | 0.14/h | 85/159 (53%) |

Pauses were injected as 25 s breath-holds at 2, 4 and 6 minutes of each record; median time to alert 18.7 s after the last breath. No slow or fast alert fired falsely. The single false pause alert is the same moment in all three conditions.

### 2. Camera step, end to end in a browser (synthetic motion)

`scripts/breathing-validation/make-video.py` + `tests/breathing-camera-browser.mjs`: MediaPipe's public sample portrait, with everything below the neck moved up and down by a real BIDMC recording (record 03), plus pixel noise, played as Chromium's fake camera through the real app, pose model and page.

| Clip | Reference (annotated) | App, median after 35 s |
|---|---|---|
| 3 px peak-to-peak movement at 480p | 17.7/min | 17/min |
| 1.5 px peak-to-peak | 18.1/min | 18/min |
| 3 px with a 25 s pause | — | Pause alert shown during the pause, cleared when breathing resumed |

### What is not proven

- The camera on **real people**: clothing, blankets, lying in bed, dim light, other people in view. The synthetic clip moves a photo; a real chest moves less uniformly. Next step: a short pilot against a chest belt or a hand count (10 people, sitting and lying, 5 minutes each).
- **Patients** (ALS, stroke, sleep apnoea) and children: not measured.
- The pause figures use simulated breath-holds; real apnoeas with chest effort (obstructive) may still show movement and not alert.
- The room sensor: interface only.

Rate bands: Royal College of Physicians, National Early Warning Score (NEWS) 2, 2017.
