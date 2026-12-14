"use client";

import { useEffect, useRef, useState } from "react";
import { CAPTURE, CHECK_CAPTURE, CHECK_TARGETS, EYE_SIZE, boardFor, calibrationFrameIsOutlier, calibrationTargets, distanceAdvice, fitGazeModel, measureDrift, reachAdvice, validateGazeModel } from "./gaze";
import { pilotLog } from "@/features/pilot/log";
import { speak } from "@/features/speech/speak";
import type { Features, GazeModel, Sample, Validation } from "./gaze";

/** Gaze features for each face result, with how open the eyes are (for slow-blink clicks). */
export type Feed = (consumer: ((f: Features, t: number, open: number | null) => void) | null) => void;
/** `guide`: how many outer dots were guided, and at how many the eyes never moved as far as asked. */
export type CalibrationResult = { model: GazeModel; validation: Validation; check: Sample[]; guide: { guided: number; unreached: number } };

/** "fit" dots teach the model, the "centre" dot lines it up (measureDrift), "check" dots measure it. */
type Step = { x: number; y: number; kind: "fit" | "centre" | "check"; baseline?: boolean };
type Advice = ReturnType<typeof reachAdvice>;

/** How long an outer dot waits for the eyes to move toward it before it is captured anyway. */
const GUIDE_MS = 5000;
/** A dot shows its hint only if the eyes have not got there this long after it settles. */
const HINT_AFTER_MS = 600;
/** The distance guide moves on by itself after this long, right distance or not. */
const DISTANCE_MS = 15000;
/** How long the distance must stay right before the dots start. */
const DISTANCE_OK_MS = 1200;

const DISTANCE_TEXT = {
  closer: "Bring the screen closer to your face.",
  back: "Move back a little, so your whole face is in view.",
  ok: "Good. Stay at this distance.",
} as const;

/** The 9 dots, centre first: the centre is where this person's eyes rest, and every outer dot is guided from it. */
function fitSteps(): Step[] {
  const dots = (calibrationTargets(9) as [number, number][]).map(([x, y]) => ({ x, y, kind: "fit" as const }));
  const centre = dots.findIndex((d) => d.x === 0.5 && d.y === 0.5);
  const [middle] = dots.splice(centre, 1);
  return [{ ...middle, baseline: true }, ...dots];
}

function hintText(a: Advice): string {
  const where = a.y && a.x ? `${a.y} and to the ${a.x}` : (a.y ?? a.x ?? "");
  return `Look further ${where}${a.head ? ". Move only your eyes, keep your head still." : "."}`;
}

const medianRow = (rows: number[][]) =>
  rows[0].map((_, i) => {
    const sorted = rows.map((r) => r[i]).sort((a, b) => a - b), mid = sorted.length >> 1;
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  });

/**
 * Full screen, one step at a time, guided throughout.
 *
 * First the distance: Asha asks the person to come closer until their eyes are big enough in the
 * camera (more pixels per eye, less jitter), and moves on once they stay there. Then the dots.
 * "calibrate" fits a new model from 9 dots, centre first: the centre is where the eyes rest, and at
 * each outer dot Asha waits until the eyes have really moved toward it (the iris for left-right, the
 * lids for up-down), saying "look further up" or "move only your eyes" if not. Someone whose eyes
 * cannot go further is captured after a few seconds anyway, so their own range becomes the edge.
 * Then a centre dot lines the model up, and 3 new dots measure it. "check" lines up and measures an
 * existing model. A dot that gets too few usable eye frames is repeated, and after two repeats the
 * calibration stops and says why.
 */
export function Calibration({ mode, model: existing, feed, onDone, onCancel }: { mode: "calibrate" | "check"; model?: GazeModel | null; feed: Feed; onDone: (r: CalibrationResult) => void; onCancel: (reason?: string) => void }) {
  const steps = useRef<Step[]>([
    ...(mode === "calibrate" ? fitSteps() : []),
    { x: 0.5, y: 0.5, kind: "centre" as const },
    ...(CHECK_TARGETS as [number, number][]).map(([x, y]) => ({ x, y, kind: "check" as const })),
  ]);
  const [stage, setStage] = useState<"distance" | "dots">("distance");
  const [distance, setDistance] = useState<{ advice: keyof typeof DISTANCE_TEXT | null; size: number | null; reason: string }>({ advice: null, size: null, reason: "" });
  const [index, setIndex] = useState(0);
  const [hint, setHint] = useState("");
  const [arrow, setArrow] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<"settle" | "capture">("settle");
  // Shown while the person has drifted back from the distance the guide found.
  const [tooFar, setTooFar] = useState(false);
  const done = useRef(false);
  const fit = useRef<Sample[]>([]);
  const check = useRef<Sample[]>([]);
  const baseline = useRef<number[] | null>(null);
  const guide = useRef({ guided: 0, unreached: 0 });
  const model = useRef<GazeModel | null>(existing ?? null);
  const cb = useRef({ onDone, onCancel });
  useEffect(() => {
    cb.current = { onDone, onCancel };
  });
  // Spoken guidance, never more often than every few seconds.
  const lastSaid = useRef(0);
  const say = (text: string) => {
    const now = performance.now();
    if (now - lastSaid.current < 2500) return;
    lastSaid.current = now;
    speak(text);
  };
  const sayRef = useRef(say);
  useEffect(() => {
    sayRef.current = say;
  });

  // The distance guide.
  useEffect(() => {
    if (stage !== "distance") return;
    const startedAt = performance.now();
    let okSince: number | null = null;
    let said: string | null = null;
    feed((f) => {
      const now = performance.now();
      const advice = f.valid ? distanceAdvice(f.eyeSize) : null;
      setDistance({ advice, size: f.valid && Number.isFinite(f.eyeSize) ? f.eyeSize! : null, reason: f.valid ? "" : f.reason });
      if (advice && advice !== said) {
        said = advice;
        sayRef.current(DISTANCE_TEXT[advice]);
      }
      if (advice === "ok") {
        okSince ??= now;
        if (now - okSince >= DISTANCE_OK_MS) setStage("dots");
      } else okSince = null;
      if (now - startedAt > DISTANCE_MS) setStage("dots");
    });
    return () => feed(null);
  }, [stage, feed]);

  // The dots.
  useEffect(() => {
    if (stage !== "dots") return;
    const step = steps.current[index];
    if (!step) return;
    const rule = step.kind === "fit" ? CAPTURE : CHECK_CAPTURE;
    const guided = step.kind === "fit" && !step.baseline && baseline.current !== null && (Math.abs(step.x - 0.5) >= 0.3 || Math.abs(step.y - 0.5) >= 0.3);
    if (guided) guide.current.guided++;
    let started = performance.now();
    // Frames count from here: once the eyes reached the dot (guided dots), or once it settled.
    let captureFrom: number | null = guided ? null : started + rule.settleMs;
    let retries = 0;
    let frames: Sample[] = [];
    let recent: number[][] = [];
    let first: number | null = null, last: number | null = null;
    let reason = "";
    let spoke = false;
    let farSince: number | null = null;
    setPhase("settle");
    setHint("");
    setArrow(null);

    feed((f, t) => {
      const now = performance.now();
      if (now - started < rule.settleMs) return;
      if (!f.valid) {
        reason = f.reason;
        return;
      }
      // Drifting back from the screen loses the pixels the distance guide found.
      if (distanceAdvice(f.eyeSize) === "closer") {
        farSince ??= now;
        if (now - farSince > 1000) {
          reason = DISTANCE_TEXT.closer;
          setTooFar(true);
        }
      } else {
        farSince = null;
        setTooFar(false);
      }
      if (captureFrom === null) {
        recent = [...recent.slice(-2), f.values];
        const a = reachAdvice(baseline.current!, medianRow(recent), step);
        const waited = now - started - rule.settleMs;
        if (a.reached || waited > GUIDE_MS) {
          if (!a.reached) guide.current.unreached++;
          captureFrom = now;
          setHint("");
          setArrow(null);
        } else if (waited > HINT_AFTER_MS) {
          const text = hintText(a);
          setHint(text);
          setArrow(Math.atan2(a.y === "up" ? -1 : a.y === "down" ? 1 : 0, a.x === "left" ? -1 : a.x === "right" ? 1 : 0));
          if (!spoke) {
            spoke = true;
            sayRef.current(text);
          }
        }
        return;
      }
      if (now < captureFrom) return;
      // A frame captured mid-saccade is labelled with this target, and that
      // label is wrong. The frames already captured for this target say what
      // this person's eyes look like when they are on it, so a frame that is
      // far from all of them is not a frame of this target.
      if (calibrationFrameIsOutlier(f.values, frames.map((s) => s.features))) return;
      frames.push({ features: f.values, image: f.image ?? null, x: step.x, y: step.y });
      first ??= t;
      last = t;
    });

    const finish = () => {
      if (done.current) return;
      if (step.kind === "check") check.current.push(...frames);
      else if (step.kind === "fit") fit.current.push(...frames);
      if (step.baseline) baseline.current = medianRow(frames.map((s) => s.features));
      const next = index + 1;
      try {
        if (step.kind === "fit" && steps.current[next]?.kind !== "fit") model.current = fitGazeModel(fit.current) as unknown as GazeModel;
        if (step.kind === "centre") model.current = { ...model.current!, drift: measureDrift(model.current, frames) };
        if (next >= steps.current.length) {
          done.current = true;
          feed(null);
          const validation = validateGazeModel(model.current, check.current) as Validation;
          const drift = (model.current as { drift?: { features?: { x: number; y: number } | null; eyes?: { x: number; y: number } | null } }).drift;
          pilotLog("gaze_check", { meanError: validation.meanError, p90Error: validation.p90Error, passed: validation.passed, board: boardFor(validation), samples: validation.samples, source: validation.source, featuresMeanError: validation.featuresMeanError, eyesMeanError: validation.eyesMeanError, driftX: drift?.[validation.source === "eyes" ? "eyes" : "features"]?.x ?? null, driftY: drift?.[validation.source === "eyes" ? "eyes" : "features"]?.y ?? null, guided: guide.current.guided, unreached: guide.current.unreached });
          cb.current.onDone({ model: { ...model.current!, validation }, validation, check: check.current, guide: { ...guide.current } });
          return;
        }
      } catch (e) {
        done.current = true;
        feed(null);
        cb.current.onCancel((e as Error).message);
        return;
      }
      setIndex(next);
    };

    const timer = setInterval(() => {
      const now = performance.now();
      if (captureFrom !== null && now >= captureFrom) setPhase("capture");
      const span = first !== null && last !== null ? last - first : 0;
      if (frames.length >= rule.minFrames && span >= rule.minMs) {
        clearInterval(timer);
        finish();
        return;
      }
      // While guiding, the dot waits for the eyes (the guide gives up after GUIDE_MS of usable frames);
      // without any usable frame for that long, it is a lost face, handled like a dot without frames.
      const limit = captureFrom === null ? started + rule.settleMs + GUIDE_MS + 2000 : captureFrom + rule.maxMs - rule.settleMs;
      if (now > limit) {
        if (retries >= rule.retries) {
          clearInterval(timer);
          done.current = true;
          feed(null);
          cb.current.onCancel(reason || "Asha could not see your eyes clearly enough at this dot.");
          return;
        }
        retries++;
        started = now;
        captureFrom = captureFrom === null || guided ? null : started + rule.settleMs;
        frames = [];
        recent = [];
        first = last = null;
        setPhase("settle");
        setAttempt((n) => n + 1);
        setArrow(null);
        setHint(reason ? `${reason} Trying this dot again.` : "Trying this dot again. Keep looking at the centre.");
      }
    }, 50);
    return () => {
      clearInterval(timer);
      feed(null);
    };
  }, [stage, index, feed]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        done.current = true;
        feed(null);
        cb.current.onCancel();
      }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [feed]);

  const stop = (
    <button
      onClick={() => {
        done.current = true;
        feed(null);
        cb.current.onCancel();
      }}
      className="absolute right-4 bottom-4 rounded-full px-4 py-2 text-sm font-medium text-muted ring-1 ring-line hover:bg-wash"
    >
      Stop
    </button>
  );

  if (stage === "distance") {
    // The meter runs to twice the "back" limit; the target band is drawn between the two limits.
    const scale = EYE_SIZE.near * 1.4;
    const at = distance.size === null ? null : Math.min(1, distance.size / scale);
    return (
      <div className="fixed inset-0 z-[60] grid place-items-center bg-surface p-6" role="dialog" aria-modal="true" aria-label="Gaze calibration: distance" data-testid="calibration" data-stage="distance">
        <div className="w-full max-w-md text-center">
          <h2 className="text-xl font-semibold text-heading">First, the right distance</h2>
          <p className="mt-2 text-sm text-muted">The closer your eyes are to the camera, the more accurately Asha can follow them. Keep your whole face in view.</p>
          <div className="relative mt-6 h-4 rounded-full bg-wash ring-1 ring-line" aria-hidden="true">
            <span className="absolute inset-y-0 rounded-full bg-good-soft ring-1 ring-good-line" style={{ left: `${(EYE_SIZE.far / scale) * 100}%`, width: `${((EYE_SIZE.near - EYE_SIZE.far) / scale) * 100}%` }} />
            {at !== null && <span data-testid="distance-dot" className="absolute top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand ring-2 ring-surface transition-all duration-150" style={{ left: `${at * 100}%` }} />}
          </div>
          <div className="mt-1 flex justify-between text-xs text-muted" aria-hidden="true">
            <span>Too far</span>
            <span>Too close</span>
          </div>
          <p role="status" aria-live="polite" className={`mt-5 text-lg font-medium ${distance.advice === "ok" ? "text-good" : "text-ink"}`} data-testid="distance-advice" data-advice={distance.advice ?? ""}>
            {distance.advice ? DISTANCE_TEXT[distance.advice] : distance.reason || "Looking for your eyes…"}
          </p>
          <button onClick={() => setStage("dots")} className="mt-6 rounded-full px-5 py-2 text-sm font-medium text-ink ring-1 ring-line hover:bg-wash">
            Continue at this distance
          </button>
        </div>
        {stop}
      </div>
    );
  }

  const step = steps.current[index];
  const total = steps.current.length;
  return (
    <div className="fixed inset-0 z-[60] bg-surface" role="dialog" aria-modal="true" aria-label="Gaze calibration" data-testid="calibration" data-stage="dots">
      <p className="absolute inset-x-0 top-5 text-center text-sm text-muted">
        {step?.kind === "check" ? "Checking accuracy" : step?.kind === "centre" || step?.baseline ? "Lining up" : "Calibrating"} · dot {index + 1} of {total}. Look at the centre of the dot{step?.kind === "fit" && !step.baseline ? " with your eyes, keeping your head still" : ""}.
      </p>
      {/* The cap is a share of the containing block, not of the viewport:
          90vw includes the scrollbar and could push past the panel. */}
      {tooFar && !hint && (
        <p role="status" data-testid="calibration-distance" className="absolute inset-x-0 top-12 mx-auto w-fit max-w-[min(90%,34rem)] rounded-2xl bg-warn-soft px-5 py-2.5 text-center text-base font-medium text-warn ring-1 ring-warn-line">
          {DISTANCE_TEXT.closer}
        </p>
      )}
      {hint && (
        <p role="status" data-testid="calibration-hint" className="absolute inset-x-0 top-12 mx-auto w-fit max-w-[min(90%,34rem)] rounded-2xl bg-warn-soft px-5 py-2.5 text-center text-base font-medium text-warn ring-1 ring-warn-line">
          {hint}
        </p>
      )}
      {step && (
        <span
          key={`${index}-${attempt}`}
          data-testid="gaze-target"
          data-x={step.x}
          data-y={step.y}
          data-phase={phase}
          className="absolute grid size-12 -translate-x-1/2 -translate-y-1/2 place-items-center"
          style={{ left: `${step.x * 100}%`, top: `${step.y * 100}%` }}
        >
          <span className={`absolute inset-0 rounded-full border-2 border-brand ${phase === "settle" ? "animate-ping" : ""}`} />
          <span className={`size-3 rounded-full ${phase === "capture" ? "bg-brand" : "bg-brand/50"}`} />
          {/* Which way to move the eyes, pointing off the dot toward the edge it sits on. */}
          {arrow !== null && (
            <span aria-hidden="true" data-testid="calibration-arrow" className="absolute text-3xl font-bold text-warn" style={{ transform: `rotate(${arrow}rad) translateX(2.5rem)` }}>
              →
            </span>
          )}
        </span>
      )}
      {stop}
    </div>
  );
}
