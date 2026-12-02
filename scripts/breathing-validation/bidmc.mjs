// Public-data check of the breathing monitor (src/features/breathing/engine.js) on BIDMC:
// 53 eight-minute recordings of adult ICU patients (PhysioNet, ODC-BY 1.0), with the impedance
// breathing signal (RESP, 125 Hz) and every breath marked by two human annotators.
//
// What it measures: the monitor's own maths (filter, rate, pause and alert logic) on real human
// breathing, resampled to camera rate (15 Hz) and with camera-like noise added. What it does NOT
// measure: how well a camera turns chest movement into that signal. That needs video with a
// reference belt (e.g. a pilot with a chest strap), which this cloud can't download.
//
// Usage: node scripts/breathing-validation/bidmc.mjs <folder with bidmc_XX_Signals.csv and _Breaths.csv> [out.json]
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { BreathingMonitor } from "../../src/features/breathing/engine.js";

const dir = process.argv[2];
const out = process.argv[3];
if (!dir) throw new Error("Pass the BIDMC csv folder");

function rng(seed) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
}
const gauss = (r) => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());
const std = (a) => {
  const m = a.reduce((s, v) => s + v, 0) / a.length;
  return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length);
};

function load(id) {
  const sig = readFileSync(join(dir, `bidmc_${id}_Signals.csv`), "utf8").trim().split("\n").slice(1);
  const col = 1; // RESP
  const resp = sig.map((l) => Number(l.split(",")[col]));
  const br = readFileSync(join(dir, `bidmc_${id}_Breaths.csv`), "utf8").trim().split("\n").slice(1);
  const breaths = br.map((l) => Number(l.split(",")[0])).filter(Number.isFinite).map((n) => (n / 125) * 1000);
  return { resp, breaths };
}

/** Reference rate over [t0, t1] from annotator 1's breaths. */
function refRate(breaths, t0, t1) {
  const b = breaths.filter((t) => t >= t0 && t <= t1);
  if (b.length < 3) return null;
  return ((b.length - 1) / ((b.at(-1) - b[0]) / 1000)) * 60;
}

const CONDITIONS = {
  clean: { noise: 0, drift: 0 },
  camera_noise: { noise: 0.3, drift: 0.02 }, // white noise 0.3 x signal SD, slow random-walk drift
  heavy_noise: { noise: 0.6, drift: 0.04 },
};

function runRecord(id, cond, { pauses = [] } = {}) {
  const { resp, breaths } = load(id);
  const sd = std(resp);
  const r = rng(Number(id) * 101 + cond.noise * 1000);
  const m = new BreathingMonitor();
  const step = 125 / 15;
  let walk = 0, lastUpd = -1e9;
  const rows = [], events = [];
  for (let k = 0; k * step < resp.length; k++) {
    const i = Math.floor(k * step);
    const t = (i / 125) * 1000;
    let v = resp[i];
    const inPause = pauses.find((p) => t >= p.at && t < p.at + p.s * 1000);
    if (inPause) v = inPause.hold; // breathing stops: the chest stays where it was
    walk += cond.drift * sd * gauss(r) * 0.1;
    v += cond.noise * sd * gauss(r) + walk;
    m.push({ t, v, present: true, moving: false });
    if (t - lastUpd >= 500) {
      lastUpd = t;
      const u = m.update(t);
      events.push(...u.events);
      rows.push({ t, rate: u.state.rate, status: u.state.status, ref: refRate(breaths, t - 30000, t) });
    }
  }
  return { rows, events, breaths, resp };
}

const ids = Array.from({ length: 53 }, (_, i) => String(i + 1).padStart(2, "0")).filter((id) => existsSync(join(dir, `bidmc_${id}_Signals.csv`)));
const result = { dataset: "BIDMC PPG and Respiration (PhysioNet, ODC-BY 1.0)", records: ids.length, engine: "src/features/breathing/engine.js", conditions: {} };

for (const [name, cond] of Object.entries(CONDITIONS).filter(([n]) => !process.env.COND || process.env.COND.split(",").includes(n))) {
  const errs = [], perRecord = [];
  let total = 0, given = 0, falsePause = 0, falseSlow = 0, falseFast = 0, minutes = 0;
  let injected = 0, caught = 0;
  const delays = [];
  for (const id of ids) {
    // Unmodified recording: rate accuracy and false alarms.
    const { rows, events, breaths, resp } = runRecord(id, cond);
    const scored = rows.filter((x) => x.t >= 30000 && x.ref != null);
    total += scored.length;
    const e = scored.filter((x) => x.rate != null).map((x) => Math.abs(x.rate - x.ref));
    given += e.length;
    errs.push(...e);
    perRecord.push({ id, mae: e.length ? +(e.reduce((s, v) => s + v, 0) / e.length).toFixed(2) : null, coverage: +(e.length / (scored.length || 1)).toFixed(2), refMedian: Math.round(scored.map((x) => x.ref).sort((a, b) => a - b)[scored.length >> 1] ?? 0) });
    minutes += resp.length / 125 / 60;
    // A real gap between annotated breaths of >= 20 s would make a pause alert correct.
    const gaps = breaths.slice(1).map((t, i) => ({ at: breaths[i], s: (t - breaths[i]) / 1000 })).filter((g) => g.s >= 20);
    for (const ev of events) {
      const real = gaps.some((g) => ev.at >= g.at && ev.at <= g.at + g.s * 1000 + 5000);
      if (ev.kind === "pause" && !real) falsePause++;
      // Slow/fast alerts count as false when the annotated rate over the past minute was not in that band.
      const ref = refRate(breaths, ev.at - 60000, ev.at);
      if (ev.kind === "slow" && !(ref != null && ref <= 10)) falseSlow++;
      if (ev.kind === "fast" && !(ref != null && ref >= 23)) falseFast++;
    }
    // Injected pauses: 25 s breath-holds at 2, 4 and 6 minutes.
    const pauses = [120000, 240000, 360000].map((at) => {
      const i = Math.floor((at / 1000) * 125);
      return { at, s: 25, hold: resp[i] };
    });
    const withPause = runRecord(id, cond, { pauses });
    for (const p of pauses) {
      injected++;
      const hit = withPause.events.find((ev) => ev.kind === "pause" && ev.at >= p.at && ev.at <= p.at + 32000);
      if (hit) { caught++; delays.push((hit.at - p.at) / 1000); }
    }
  }
  errs.sort((a, b) => a - b);
  const mae = errs.reduce((s, v) => s + v, 0) / (errs.length || 1);
  result.conditions[name] = {
    noise: cond,
    rate: {
      mae: +mae.toFixed(2),
      median: +(errs[errs.length >> 1] ?? 0).toFixed(2),
      p90: +(errs[Math.floor(errs.length * 0.9)] ?? 0).toFixed(2),
      within2: +(errs.filter((x) => x <= 2).length / (errs.length || 1)).toFixed(3),
      within3: +(errs.filter((x) => x <= 3).length / (errs.length || 1)).toFixed(3),
      coverage: +(given / (total || 1)).toFixed(3),
    },
    falseAlerts: { minutes: Math.round(minutes), pause: falsePause, slow: falseSlow, fast: falseFast, perHour: +(((falsePause + falseSlow + falseFast) / minutes) * 60).toFixed(2) },
    injectedPauses: { injected, caught, sensitivity: +(caught / injected).toFixed(3), medianDelayS: delays.sort((a, b) => a - b)[delays.length >> 1] ?? null },
    perRecord,
  };
  const c = result.conditions[name];
  console.log(name, JSON.stringify({ rate: c.rate, falseAlerts: c.falseAlerts, injectedPauses: c.injectedPauses }));
}
if (out) writeFileSync(out, JSON.stringify(result, null, 2));
