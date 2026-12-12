import assert from "node:assert/strict";
import test from "node:test";
import { BreathingMonitor, band, bandpass, findBreaths, spectralRate } from "../src/features/breathing/engine.js";

// Deterministic noise so the tests never flake.
function rng(seed = 7) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296) - 0.5;
}

/** Feeds `seconds` of a breathing-like signal at 15 Hz; `rateAt(t)` gives breaths/min (0 = pause). */
function feed(m, { from = 0, seconds, rateAt, amp = 1, noise = 0.05, moving = () => false, present = () => true, drift = 0 }) {
  const r = rng(from + 3);
  let phase = feed.phase ?? 0;
  let last = null;
  for (let t = from; t < from + seconds * 1000; t += 1000 / 15) {
    const rate = rateAt(t);
    phase += (2 * Math.PI * rate) / 60 / 15;
    const v = (rate ? amp * Math.sin(phase) : 0) + noise * r() + drift * (t / 1000);
    m.push({ t, v, present: present(t), moving: moving(t) });
    if (!last || t - last >= 500) {
      last = t;
      m.update(t);
    }
  }
  feed.phase = phase;
  return m.update(from + seconds * 1000);
}

test("rate bands follow NEWS2", () => {
  assert.equal(band(8), "slow");
  assert.equal(band(10), "low");
  assert.equal(band(16), "normal");
  assert.equal(band(22), "raised");
  assert.equal(band(25), "fast");
});

test("spectral rate finds a 15/min sine", () => {
  const fs = 10;
  const y = Array.from({ length: 300 }, (_, i) => Math.sin((2 * Math.PI * 0.25 * i) / fs));
  const s = spectralRate(bandpass(y, fs, 0.1, 1), fs, 0.1, 1);
  assert.ok(Math.abs(s.rate - 15) < 0.5, `got ${s.rate}`);
  assert.ok(s.concentration > 0.8);
});

test("peaks ignore ripples smaller than the prominence", () => {
  const fs = 10;
  const y = Array.from({ length: 300 }, (_, i) => Math.sin((2 * Math.PI * 0.2 * i) / fs) + 0.1 * Math.sin((2 * Math.PI * 0.9 * i) / fs));
  const p = findBreaths(y, fs, 0.5);
  assert.ok(p.length >= 5 && p.length <= 6, `found ${p.length}`);
});

for (const rate of [7, 12, 16, 22, 30]) {
  test(`reads ${rate}/min within 1.5`, () => {
    feed.phase = 0;
    const m = new BreathingMonitor();
    const { state } = feed(m, { seconds: 45, rateAt: () => rate, noise: 0.2, drift: 0.01 });
    assert.equal(state.status, "reading");
    assert.ok(Math.abs(state.rate - rate) <= 1.5, `got ${state.rate}`);
  });
}

test("a 25 s pause raises one pause alert, and breathing again clears it", () => {
  feed.phase = 0;
  const m = new BreathingMonitor();
  feed(m, { seconds: 40, rateAt: () => 15 });
  const events = [];
  const orig = m.update.bind(m);
  m.update = (t) => {
    const r = orig(t);
    events.push(...r.events);
    return r;
  };
  const r = feed(m, { from: 40000, seconds: 26, rateAt: () => 0 });
  assert.equal(r.state.status, "paused");
  assert.equal(events.filter((e) => e.kind === "pause").length, 1);
  const after = feed(m, { from: 66000, seconds: 20, rateAt: () => 15 });
  assert.notEqual(after.state.status, "paused");
  assert.ok(!after.state.alerts.some((a) => a.kind === "pause"));
});

test("a 12 s gap between breaths is not a pause", () => {
  feed.phase = 0;
  const m = new BreathingMonitor();
  feed(m, { seconds: 40, rateAt: () => 15 });
  feed(m, { from: 40000, seconds: 12, rateAt: () => 0 });
  const r = feed(m, { from: 52000, seconds: 10, rateAt: () => 15 });
  assert.ok(!r.state.alerts.length);
});

test("moving blocks the reading and never raises a pause", () => {
  feed.phase = 0;
  const m = new BreathingMonitor();
  feed(m, { seconds: 30, rateAt: () => 15 });
  const r = feed(m, { from: 30000, seconds: 40, rateAt: () => 0, moving: () => true });
  assert.equal(r.state.status, "moving");
  assert.ok(!r.state.alerts.length);
});

test("fast breathing alerts only after a full minute", () => {
  feed.phase = 0;
  const m = new BreathingMonitor();
  let r = feed(m, { seconds: 50, rateAt: () => 30 });
  assert.ok(!r.state.alerts.some((a) => a.kind === "fast"), "too early");
  r = feed(m, { from: 50000, seconds: 40, rateAt: () => 30 });
  assert.ok(r.state.alerts.some((a) => a.kind === "fast"));
});

test("stillness alert after the caregiver's limit", () => {
  feed.phase = 0;
  const m = new BreathingMonitor({ stillnessMin: 1 });
  const r = feed(m, { seconds: 70, rateAt: () => 14 });
  assert.ok(r.state.alerts.some((a) => a.kind === "stillness"));
  assert.ok(!r.state.alerts.some((a) => a.kind !== "stillness"));
});

test("nobody in view: no reading, no alerts", () => {
  const m = new BreathingMonitor();
  const r = feed(m, { seconds: 60, rateAt: () => 0, present: () => false });
  assert.equal(r.state.status, "away");
  assert.equal(r.state.alerts.length, 0);
});

test("profile shift recovers a sub-row movement", async () => {
  const { profileShift } = await import("../src/features/breathing/engine.js");
  const prof = (off) => Array.from({ length: 120 }, (_, i) => 100 + 60 * Math.tanh((i - 60 - off) / 3) + 10 * Math.sin((i - off) / 5));
  for (const off of [-1.6, -0.4, 0, 0.3, 1.2]) {
    const r = profileShift(prof(0), prof(off));
    assert.ok(Math.abs(r.shift - off) < 0.15, `off ${off} got ${r.shift}`);
  }
});

test("server accepts breathing and stillness alerts from the monitor, and the rate in status", async () => {
  const { eventValue, safeStatus } = await import("../src/server/lib/logic.js");
  for (const kind of ["breathing", "stillness"]) {
    const ev = eventValue({ kind, source: "monitor", text: "No clear breathing movement for 21 seconds", confirmed: true });
    assert.equal(ev.kind, kind);
    assert.equal(ev.source, "monitor");
    assert.equal(ev.confirmed, true);
  }
  assert.equal(safeStatus({ module: "breathing", breathing: 17.4 }).breathing, 17);
  assert.equal(safeStatus({ module: "breathing" }).module, "breathing");
  assert.equal(safeStatus({ breathing: 300 }).breathing, null);
});

