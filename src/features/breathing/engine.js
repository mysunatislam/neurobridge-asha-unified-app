// Contactless breathing monitor: turns a breathing-motion signal into a rate, a waveform and
// caregiver alerts. It does not care where the signal comes from: the camera source measures
// tiny up-and-down movement of the shoulders and chest, and a future room sensor (an ESP32
// reading Wi-Fi channel state information) can push the same kind of samples. Plain JS with no
// browser APIs, so Node tests and the public-data validation run this exact code.

export const BREATHING_VERSION = "1.0.0";

/**
 * Defaults. Rate bands follow NEWS2 (Royal College of Physicians, 2017): 12-20 is the normal
 * adult resting range, 9-11 and 21-24 score, and <=8 or >=25 is the red band. Alerts fire only
 * for the red band held for a full minute, or for a pause, so a single noisy window can't page
 * a caregiver. Pause and stillness limits are caregiver settings, not clinical cut-offs.
 */
export const BREATHING_DEFAULTS = {
  sampleHz: 10,
  windowS: 30, // seconds of signal behind each rate
  firstRateS: 15, // first rate after this much clean signal
  bandLowHz: 0.1, // 6 breaths/min
  bandHighHz: 1.0, // 60 breaths/min
  slowAt: 8, // <= this is "slow" (alert)
  fastAt: 25, // >= this is "fast" (alert)
  sustainS: 60, // slow/fast must hold this long
  pauseS: 20, // no clear breathing movement this long = pause alert
  stillnessMin: 120, // no body movement this long = stillness alert (turning guidance: every 2 h)
  lowSize: 0.4, // breathing size below this share of usual counts towards a pause
  fullBreath: 0.45, // share of a usual breath's height that counts as a breath for the pause timer
  repeatMin: 10, // the same alert is sent again at most this often while it lasts
};

export const BANDS = [
  { id: "slow", max: 8, label: "Slow" },
  { id: "low", max: 11, label: "Below usual" },
  { id: "normal", max: 20, label: "Usual range" },
  { id: "raised", max: 24, label: "Above usual" },
  { id: "fast", max: Infinity, label: "Fast" },
];

export const band = (rate, slowAt = 8, fastAt = 25) =>
  rate == null ? null : rate <= slowAt ? "slow" : rate < 12 ? "low" : rate <= 20 ? "normal" : rate < fastAt ? "raised" : "fast";

const median = (a) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** RBJ biquad coefficients. */
function biquad(type, f0, fs, q = Math.SQRT1_2) {
  const w = (2 * Math.PI * f0) / fs, c = Math.cos(w), al = Math.sin(w) / (2 * q);
  const b = type === "low" ? [(1 - c) / 2, 1 - c, (1 - c) / 2] : [(1 + c) / 2, -(1 + c), (1 + c) / 2];
  const a0 = 1 + al;
  return { b: b.map((x) => x / a0), a: [(-2 * c) / a0, (1 - al) / a0] };
}
function run(x, { b, a }) {
  const y = new Array(x.length);
  let x1 = x[0], x2 = x[0], y1 = 0, y2 = 0;
  // Start from the steady state of the first sample to limit the start-up transient.
  const dc = (b[0] + b[1] + b[2]) / (1 + a[0] + a[1]);
  y1 = y2 = dc * x[0];
  for (let i = 0; i < x.length; i++) {
    const v = b[0] * x[i] + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}
/** Zero-phase band-pass (forward and backward), so breath times aren't delayed. */
export function bandpass(x, fs, lo, hi) {
  if (x.length < 4) return x.slice();
  const mean = x.reduce((s, v) => s + v, 0) / x.length;
  let y = x.map((v) => v - mean);
  for (const f of [biquad("high", lo, fs), biquad("low", hi, fs)]) {
    y = run(y, f);
    y = run(y.reverse(), f).reverse();
  }
  return y;
}

/** Linear-interpolated uniform resample of {t (ms), v} rows between t0 and t1. */
export function resample(rows, hz, t0, t1) {
  const out = [];
  const step = 1000 / hz;
  let j = 0;
  for (let t = t0; t <= t1; t += step) {
    while (j < rows.length - 2 && rows[j + 1].t < t) j++;
    const a = rows[j], b = rows[j + 1] ?? a;
    const f = b.t === a.t ? 0 : Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t)));
    out.push(a.v + (b.v - a.v) * f);
  }
  return out;
}

/**
 * Dominant breathing frequency over the band, from a Hann-windowed DFT on a fine grid.
 * `concentration` is the share of band power within +-0.05 Hz of the peak (0..1).
 */
export function spectralRate(y, fs, lo, hi) {
  const n = y.length;
  if (n < fs * 8) return null;
  const w = y.map((v, i) => v * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1))));
  const freqs = [], power = [];
  for (let f = lo; f <= hi + 1e-9; f += 0.005) {
    let re = 0, im = 0;
    const k = (2 * Math.PI * f) / fs;
    for (let i = 0; i < n; i++) { re += w[i] * Math.cos(k * i); im -= w[i] * Math.sin(k * i); }
    freqs.push(f); power.push(re * re + im * im);
  }
  let p = 0;
  for (let i = 1; i < power.length; i++) if (power[i] > power[p]) p = i;
  const total = power.reduce((s, v) => s + v, 0) || 1;
  let near = 0;
  for (let i = 0; i < power.length; i++) if (Math.abs(freqs[i] - freqs[p]) <= 0.05) near += power[i];
  let f = freqs[p];
  if (p > 0 && p < power.length - 1) {
    const [a, b, c] = [power[p - 1], power[p], power[p + 1]];
    const d = a - 2 * b + c;
    if (d < 0) f += (0.5 * (a - c) / d) * 0.005;
  }
  return { hz: f, rate: f * 60, concentration: near / total, atEdge: p === 0 || p === power.length - 1 };
}

/**
 * Breaths as peaks of the filtered signal, with hysteresis: a peak is confirmed only once the
 * signal has fallen `minProminence` below it, and the next peak needs a rise of the same size
 * from the trough in between. Small ripples therefore never count as breaths.
 * Returns [{i, amp}] with amp = rise from the previous trough to the peak.
 */
export function findBreaths(y, fs, minProminence, maxRateHz = 1.0) {
  const minGap = Math.round((fs / maxRateHz) * 0.9);
  const out = [];
  if (!(minProminence > 0) || y.length < 3) return out;
  let seekMax = false;
  let lo = y[0], hi = y[0], hiI = 0, trough = y[0];
  for (let i = 1; i < y.length; i++) {
    const v = y[i];
    if (seekMax) {
      if (v > hi) { hi = v; hiI = i; }
      if (v < hi - minProminence) {
        const prev = out.at(-1);
        const amp = hi - trough;
        if (prev && hiI - prev.i < minGap) { if (amp > prev.amp) out[out.length - 1] = { i: hiI, amp }; }
        else out.push({ i: hiI, amp });
        seekMax = false; lo = v;
      }
    } else {
      if (v < lo) lo = v;
      if (v > lo + minProminence) { trough = lo; seekMax = true; hi = v; hiI = i; }
    }
  }
  return out;
}

/**
 * Live monitor. Push samples as they arrive; read `state` after each `update(now)`.
 *
 * Sample: { t: ms, v: breathing displacement (any unit), present: person in view,
 *           moving: gross body movement right now (signal unreliable), quality?: 0..1 }
 * Motion: markMoved(t) records large body movement for the stillness timer.
 */
export class BreathingMonitor {
  constructor(options = {}) {
    this.o = { ...BREATHING_DEFAULTS, ...options };
    this.reset();
  }
  configure(options = {}) {
    this.o = { ...this.o, ...options };
  }
  reset(now = null) {
    this.rows = [];
    this.rmsHist = [];
    this.lowSince = null;
    this.lastRms = null;
    this.amps = []; // {t, amp} of accepted breaths, for the amplitude reference
    this.breathTimes = [];
    this.lastBreathAt = null;
    this.rates = []; // {t, rate|null}
    this.lastMovedAt = now;
    this.lastMovingAt = null;
    this.presentSince = null;
    this.alerts = {}; // kind -> {since, sentAt}
    this.state = { status: "waiting", rate: null, confidence: 0, waveform: [], band: null, secondsSinceBreath: null, stillMinutes: null, alerts: [], reason: "Waiting for a signal" };
  }
  push(s) {
    if (!Number.isFinite(s.t)) return;
    const last = this.rows.at(-1);
    if (last && s.t <= last.t) return;
    if (!s.present) {
      this.presentSince = null;
      this.rows.push({ t: s.t, v: last?.v ?? 0, present: false, moving: false });
    } else {
      this.presentSince ??= s.t;
      this.rows.push({ t: s.t, v: Number.isFinite(s.v) ? s.v : last?.v ?? 0, present: true, moving: !!s.moving });
      if (s.moving) { this.lastMovingAt = s.t; this.markMoved(s.t); }
    }
    const keep = s.t - Math.max(this.o.windowS, this.o.pauseS * 2, 60) * 1000 - 5000;
    let cut = 0;
    while (cut < this.rows.length && this.rows[cut].t < keep) cut++;
    if (cut) this.rows.splice(0, cut);
  }
  markMoved(t) {
    this.lastMovedAt = t;
  }
  /** Clean stretch at the end of the buffer: present and not moving (with 3 s settling after movement). */
  cleanTail(now) {
    let i = this.rows.length - 1;
    while (i >= 0 && this.rows[i].present && !this.rows[i].moving && !(this.lastMovingAt && this.rows[i].t < this.lastMovingAt + 3000)) i--;
    return this.rows.slice(i + 1).filter((r) => r.t >= now - this.o.windowS * 2000);
  }
  update(now) {
    const o = this.o;
    const fs = o.sampleHz;
    const last = this.rows.at(-1);
    const present = !!last?.present && now - last.t < 2000;
    if (this.lastMovedAt == null && present) this.lastMovedAt = now;
    const st = { ...this.state, alerts: [] };
    const events = [];
    st.stillMinutes = present && this.lastMovedAt != null ? (now - this.lastMovedAt) / 60000 : null;

    const clean = present ? this.cleanTail(now) : [];
    const cleanS = clean.length > 1 ? (clean.at(-1).t - clean[0].t) / 1000 : 0;
    let rate = null, confidence = 0, wave = [];

    if (!present) {
      st.status = last ? "away" : "waiting";
      st.reason = last ? "No one in view" : "Waiting for a signal";
    } else if (this.lastMovingAt && now - this.lastMovingAt < 3000) {
      st.status = "moving";
      st.reason = "Moving: breathing can't be read until the body is still";
    } else if (cleanS < o.firstRateS) {
      st.status = "settling";
      st.reason = `Hold still: first reading after ${o.firstRateS} s`;
    }

    if (present && cleanS >= 6) {
      const t1 = clean.at(-1).t;
      const span = Math.min(cleanS, Math.max(o.windowS, o.pauseS + 10));
      const t0 = t1 - span * 1000;
      const x = resample(clean.map((r) => ({ t: r.t, v: r.v })), fs, t0, t1);
      const y = bandpass(x, fs, o.bandLowHz, o.bandHighHz);
      wave = y.slice(-o.windowS * fs);
      const ref = this.amps.length >= 3 ? median(this.amps.map((a) => a.amp)) : null;
      const sorted = [...wave].map(Math.abs).sort((a, b) => a - b);
      const spread = sorted[Math.floor(sorted.length * 0.9)] || 0;
      const floor = o.noiseFloor ?? 0;
      const prom = Math.max(floor, ref ? 0.3 * ref : 0.6 * spread);
      const peaks = findBreaths(y, fs, prom, o.bandHighHz);
      // Peaks in the last 1.5 s can still move as samples arrive; only count settled ones.
      const settled = peaks.filter((p) => p.i < y.length - 1.5 * fs);
      for (const p of settled) {
        const at = t0 + (p.i * 1000) / fs;
        // Once a reference exists, a breath must be at least FULL_BREATH of a usual one to reset
        // the pause timer: noise ripples during a pause can pass the lower detection threshold.
        if (ref && p.amp < o.fullBreath * ref) continue;
        if (this.lastBreathAt == null || at > this.lastBreathAt + 800) {
          this.lastBreathAt = at;
          this.breathTimes.push(at);
          this.amps.push({ t: at, amp: p.amp });
        }
      }
      // Breathing size: RMS of the last 8 s against the usual RMS while a rate was read. A pause
      // also shows as the size dropping to near nothing, which survives noise better than peaks.
      const tail = y.slice(-8 * fs);
      const rms = Math.sqrt(tail.reduce((s, v) => s + v * v, 0) / (tail.length || 1));
      const refRms = this.rmsHist.length >= 10 ? median(this.rmsHist) : null;
      if (refRms && rms < o.lowSize * refRms) this.lowSince ??= now - 8000;
      else this.lowSince = null;
      this.lastRms = rms;
      this.breathTimes = this.breathTimes.filter((t) => t > now - o.windowS * 1000);
      // The reference keeps the last 20 breaths however old, so a long pause stays a pause.
      this.amps = this.amps.slice(-20);

      if (cleanS >= o.firstRateS) {
        const winY = y.slice(-Math.round(Math.min(cleanS, o.windowS) * fs));
        const spec = spectralRate(winY, fs, o.bandLowHz, o.bandHighHz);
        const inWin = peaks.map((p) => t0 + (p.i * 1000) / fs).filter((t) => t >= t1 - Math.min(cleanS, o.windowS) * 1000);
        let peakRate = null;
        if (inWin.length >= 3) peakRate = ((inWin.length - 1) / ((inWin.at(-1) - inWin[0]) / 1000)) * 60;
        if (spec && !spec.atEdge && peakRate != null && Math.abs(spec.rate - peakRate) <= Math.max(2, 0.2 * peakRate)) {
          rate = (spec.rate + peakRate) / 2;
          confidence = Math.min(1, 0.5 + spec.concentration);
        } else if (spec && !spec.atEdge && spec.concentration >= 0.55) {
          rate = spec.rate;
          confidence = spec.concentration * 0.8;
        } else if (peakRate != null && spec?.concentration >= 0.35 && inWin.length >= 4) {
          rate = peakRate;
          confidence = 0.4;
        }
        if (rate != null) { st.status = "reading"; st.reason = "Camera estimate from chest and shoulder movement"; }
        else { st.status = "unclear"; st.reason = "No clear breathing rhythm: keep the chest and shoulders in view and stay still"; }
      }
    }
    st.rate = rate == null ? null : Math.round(rate);
    st.confidence = Math.round(confidence * 100) / 100;
    st.band = band(st.rate, o.slowAt, o.fastAt);
    st.waveform = wave;
    st.source = o.sourceLabel ?? st.source;
    if (st.status === "reading" && this.lastRms != null && this.lowSince == null) {
      this.rmsHist.push(this.lastRms);
      if (this.rmsHist.length > 120) this.rmsHist.shift();
    }
    if (!present || !clean.length) this.lowSince = null;
    this.rates.push({ t: now, rate: st.rate, status: st.status });
    this.rates = this.rates.filter((r) => r.t > now - (o.sustainS + 10) * 1000);

    // Pause: person in view and still, a breathing reference exists, and no breath for pauseS.
    const sinceBreath = this.lastBreathAt == null ? null : (now - this.lastBreathAt) / 1000;
    st.secondsSinceBreath = present ? sinceBreath : null;
    const stillLongEnough = cleanS >= o.pauseS;
    const hadReference = this.amps.length >= 3;
    const lowS = this.lowSince == null ? 0 : (now - this.lowSince) / 1000;
    const noBreathS = Math.max(sinceBreath ?? 0, lowS);
    const pause = present && hadReference && stillLongEnough && noBreathS >= o.pauseS;
    if (pause) { st.status = "paused"; st.reason = `No clear breathing movement for ${Math.round(noBreathS)} s`; st.rate = null; st.band = null; }

    // Slow / fast: every update over the last sustainS seconds read in the same band.
    const span = this.rates.filter((r) => r.t >= now - o.sustainS * 1000);
    const covered = span.length && now - span[0].t >= (o.sustainS - 2) * 1000;
    const readings = span.filter((r) => r.rate != null);
    const share = span.length ? readings.length / span.length : 0;
    const all = (test) => covered && share >= 0.8 && readings.every((r) => test(r.rate));
    const slow = all((r) => r <= o.slowAt);
    const fast = all((r) => r >= o.fastAt);
    const still = st.stillMinutes != null && st.stillMinutes >= o.stillnessMin;
    const med = readings.length ? Math.round(median(readings.map((r) => r.rate))) : null;

    const conditions = {
      pause: pause && { text: `No clear breathing movement for ${Math.round(noBreathS)} seconds (camera estimate). Please check now.` },
      slow: slow && { text: `Breathing has read ${med}/min or slower for ${o.sustainS} s (camera estimate). Please check.` },
      fast: fast && { text: `Breathing has read ${med}/min or faster for ${o.sustainS} s (camera estimate). Please check.` },
      stillness: still && { text: `No body movement seen for ${Math.round(st.stillMinutes)} minutes. A position change or check-in may be due.` },
    };
    for (const [kind, c] of Object.entries(conditions)) {
      const a = this.alerts[kind];
      if (!c) { delete this.alerts[kind]; continue; }
      if (!a) { this.alerts[kind] = { since: now, sentAt: now }; events.push({ kind, text: c.text, at: now }); }
      else if (now - a.sentAt >= o.repeatMin * 60000) { a.sentAt = now; events.push({ kind, text: c.text, at: now, repeat: true }); }
      st.alerts.push({ kind, since: this.alerts[kind].since, text: c.text });
    }
    this.state = st;
    return { state: st, events };
  }
}

/**
 * Vertical shift (in rows) that best maps profile `prev` onto `cur`: the camera source's
 * movement measure. Profiles are per-row mean brightness of the chest-and-shoulders region;
 * their row-to-row differences are compared, so slow lighting changes cancel out. Positive =
 * content moved down. Sub-row precision comes from a parabola through the best three shifts.
 */
export function profileShift(prev, cur, maxShift = 4) {
  const n = Math.min(prev.length, cur.length);
  if (n < maxShift * 2 + 8) return { shift: 0, error: Infinity };
  const d = (p) => {
    const g = new Float64Array(n - 1);
    for (let i = 0; i < n - 1; i++) g[i] = p[i + 1] - p[i];
    return g;
  };
  const a = d(prev), b = d(cur);
  const cost = [];
  for (let s = -maxShift; s <= maxShift; s++) {
    let sum = 0, count = 0;
    for (let i = maxShift; i < a.length - maxShift; i++) {
      const e = b[i + s] - a[i];
      sum += e * e;
      count++;
    }
    cost.push(sum / count);
  }
  let k = 0;
  for (let i = 1; i < cost.length; i++) if (cost[i] < cost[k]) k = i;
  let shift = k - maxShift;
  if (k > 0 && k < cost.length - 1) {
    const [l, c, r] = [cost[k - 1], cost[k], cost[k + 1]];
    const den = l - 2 * c + r;
    if (den > 0) shift += (0.5 * (l - r)) / den;
  }
  let energy = 0;
  for (let i = 0; i < a.length; i++) energy += a[i] * a[i];
  return { shift, error: cost[k], texture: energy / a.length, atLimit: k === 0 || k === cost.length - 1 };
}
