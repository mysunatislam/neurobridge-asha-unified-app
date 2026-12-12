import { profileShift } from "./engine.js";
import type { FrameLandmarks, Landmark } from "@/lib/engine/types";

/** One reading from any breathing source. `t` is performance.now() time in ms. */
export type BreathingSample = {
  t: number;
  /** Breathing displacement in the source's own unit (camera: rows of the chest region). */
  v: number;
  /** Someone is in view / in range. */
  present: boolean;
  /** Large body movement right now: the breathing value can't be trusted. */
  moving?: boolean;
};

/** Region the camera reads, in 0..1 video coordinates. */
export type Region = { x: number; y: number; w: number; h: number; from: "body" | "face" };

/**
 * Anything that can feed the breathing monitor. The camera is the first; a room sensor (an
 * ESP32 reading Wi-Fi channel state information by the bed) is the planned second. Both push
 * the same samples, so rate, waveform, alerts and the caregiver path don't change.
 */
export interface BreathingSource {
  readonly id: "camera" | "room-sensor";
  readonly label: string;
  start(push: (s: BreathingSample) => void, moved: (t: number) => void): Promise<void> | void;
  stop(): void;
  /** Camera only: the region being read, for the on-screen outline. */
  region?(): Region | null;
}

const ok = (p?: Landmark) => !!p && (p.visibility ?? 1) > 0.5 && p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1;

/** Shoulders-and-upper-chest box from pose points, or a box under the chin from face points. */
export function regionFrom(lm: FrameLandmarks): Region | null {
  const pose = lm.pose;
  if (pose && ok(pose[11]) && ok(pose[12])) {
    const [l, r] = [pose[11], pose[12]];
    const sw = Math.abs(l.x - r.x);
    if (sw > 0.05) {
      const cx = (l.x + r.x) / 2, sy = (l.y + r.y) / 2;
      // The aspect of the video matters: shoulder width is in x units, height in y units.
      const ar = lm.videoSize.width / lm.videoSize.height;
      const h = sw * ar * 0.85;
      return clamp({ x: cx - sw * 0.6, y: sy - h * 0.35, w: sw * 1.2, h, from: "body" });
    }
  }
  const f = lm.face;
  if (f && f[152] && f[234] && f[454]) {
    const fw = Math.abs(f[454].x - f[234].x);
    const ar = lm.videoSize.width / lm.videoSize.height;
    const cx = (f[454].x + f[234].x) / 2;
    return clamp({ x: cx - fw * 1.3, y: f[152].y + fw * ar * 0.25, w: fw * 2.6, h: fw * ar * 1.3, from: "face" });
  }
  return null;
}
function clamp(r: Region): Region | null {
  const x = Math.max(0, r.x), y = Math.max(0, r.y);
  const w = Math.min(1, r.x + r.w) - x, h = Math.min(1, r.y + r.h) - y;
  return w > 0.04 && h > 0.06 ? { ...r, x, y, w, h } : null;
}

/**
 * Camera source. Reads a small crop of the shared camera stream (no second camera, nothing
 * leaves the device): each row's mean brightness gives a profile, and the profile's shift from
 * frame to frame is the up-and-down movement of the shoulders and chest. Pose points place the
 * box; the face is the fallback.
 */
export class CameraBreathingSource implements BreathingSource {
  readonly id = "camera" as const;
  readonly label = "Camera";
  private video: HTMLVideoElement | null = null;
  private canvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
  private thumb = typeof document !== "undefined" ? document.createElement("canvas") : null;
  private roi: Region | null = null;
  private roiAt = 0;
  private prev: Float64Array | null = null;
  private prevThumb: Uint8ClampedArray | null = null;
  private thumbAt = 0;
  private disp = 0;
  private running = false;
  private lastPose: Landmark[] | null = null;
  private frameId = 0;

  constructor(private getStream: () => MediaStream | undefined | null, private subscribe: (fn: (lm: FrameLandmarks) => void) => () => void) {}
  private unsub: (() => void) | null = null;

  region() {
    return this.roi;
  }

  async start(push: (s: BreathingSample) => void, moved: (t: number) => void) {
    const stream = this.getStream();
    if (!stream) throw new Error("Start the camera first");
    const v = Object.assign(document.createElement("video"), { muted: true, playsInline: true, srcObject: stream });
    await v.play().catch(() => {});
    this.video = v;
    this.running = true;
    this.unsub = this.subscribe((lm) => this.onLandmarks(lm, moved));
    let lastT = 0;
    const tick = () => {
      if (!this.running) return;
      const t = performance.now();
      if (t - lastT >= 60) {
        lastT = t;
        const s = this.sample(t, moved);
        if (s) push(s);
      }
      this.frameId = requestAnimationFrame(tick);
    };
    this.frameId = requestAnimationFrame(tick);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.frameId);
    this.unsub?.();
    this.unsub = null;
    if (this.video) this.video.srcObject = null;
    this.video = null;
    this.prev = null;
    this.roi = null;
  }

  private onLandmarks(lm: FrameLandmarks, moved: (t: number) => void) {
    const t = performance.now();
    const next = regionFrom(lm);
    if (!next) {
      if (t - this.roiAt > 1500) this.roi = null;
      return;
    }
    // Large shifts of the box mean the person moved; small ones are ignored so the profile
    // keeps comparing the same rows.
    const r = this.roi;
    const shifted = !r || Math.abs(next.x - r.x) > r.w * 0.08 || Math.abs(next.y - r.y) > r.h * 0.08 || Math.abs(next.w - r.w) > r.w * 0.1;
    if (shifted) {
      if (r) moved(t);
      this.roi = next;
      this.prev = null;
    }
    this.roiAt = t;
    // Arms and head moving outside the box also count as movement for the stillness timer.
    const pose = lm.pose;
    if (pose && this.lastPose) {
      const sw = Math.abs((pose[11]?.x ?? 0) - (pose[12]?.x ?? 0)) || 0.2;
      const moving = [0, 13, 14, 15, 16].some((i) => ok(pose[i]) && ok(this.lastPose![i]) && Math.hypot(pose[i].x - this.lastPose![i].x, pose[i].y - this.lastPose![i].y) > sw * 0.12);
      if (moving) moved(t);
    }
    if (pose) this.lastPose = pose.map((p) => ({ ...p }));
  }

  private sample(t: number, moved: (t: number) => void): BreathingSample | null {
    const v = this.video, c = this.canvas, roi = this.roi;
    if (!v || !c || v.readyState < 2 || !v.videoWidth) return null;
    this.checkStillness(v, t, moved);
    if (!roi || t - this.roiAt > 1500) {
      this.prev = null;
      return { t, v: this.disp, present: false };
    }
    const W = v.videoWidth, H = v.videoHeight;
    const sh = Math.max(8, Math.round(roi.h * H));
    const rows = Math.min(sh, 180);
    const cols = 48;
    c.width = cols;
    c.height = rows;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(v, roi.x * W, roi.y * H, roi.w * W, sh, 0, 0, cols, rows);
    const px = ctx.getImageData(0, 0, cols, rows).data;
    const prof = new Float64Array(rows);
    for (let y = 0; y < rows; y++) {
      let s = 0;
      for (let x = 0; x < cols; x++) {
        const i = (y * cols + x) * 4;
        s += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      }
      prof[y] = s / cols;
    }
    let moving = false;
    if (this.prev && this.prev.length === rows) {
      const r = profileShift(this.prev, prof, 4);
      // A jump of several rows in 60 ms is a body movement, not a breath.
      if (r.atLimit || Math.abs(r.shift) > 2.5) {
        moving = true;
        moved(t);
      } else if (Number.isFinite(r.shift)) this.disp += r.shift * (sh / rows);
    }
    this.prev = prof;
    return { t, v: this.disp, present: true, moving };
  }

  /** Whole-frame change once a second: a share of clearly changed pixels means the body moved. */
  private checkStillness(v: HTMLVideoElement, t: number, moved: (t: number) => void) {
    if (t - this.thumbAt < 1000 || !this.thumb) return;
    this.thumbAt = t;
    const th = this.thumb;
    th.width = 64;
    th.height = 48;
    const ctx = th.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(v, 0, 0, 64, 48);
    const d = ctx.getImageData(0, 0, 64, 48).data;
    const prev = this.prevThumb;
    if (prev) {
      let changed = 0;
      for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i + 1] - prev[i + 1]) > 25) changed++;
      if (changed / (64 * 48) > 0.03) moved(t);
    }
    this.prevThumb = new Uint8ClampedArray(d);
  }
}

/**
 * Room sensor adapter (planned hardware, not shipped): an ESP32 by the bed reads Wi-Fi channel
 * state information, extracts the breathing component on the board, and streams JSON lines over
 * a local WebSocket, for example {"breath": 0.42, "motion": 0.03, "present": true}.
 * breath: breathing displacement in any unit; motion: 0..1 body-movement score; present: someone
 * is in the sensing zone. Raw CSI never leaves the board. See docs/BREATHING_MONITOR.md.
 */
export class RoomSensorSource implements BreathingSource {
  readonly id = "room-sensor" as const;
  readonly label = "Room sensor (Wi-Fi)";
  private ws: WebSocket | null = null;
  constructor(private url: string, private motionLimit = 0.2) {}
  start(push: (s: BreathingSample) => void, moved: (t: number) => void) {
    return new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(this.url);
      this.ws = ws;
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error("Couldn't reach the room sensor"));
      ws.onmessage = (e) => {
        const s = parseSensorMessage(String(e.data), performance.now(), this.motionLimit);
        if (!s) return;
        if (s.moving) moved(s.t);
        push(s);
      };
    });
  }
  stop() {
    this.ws?.close();
    this.ws = null;
  }
}

/** Validates one room-sensor message; anything malformed is dropped. */
export function parseSensorMessage(raw: string, now: number, motionLimit = 0.2): BreathingSample | null {
  try {
    const m = JSON.parse(raw) as { breath?: unknown; motion?: unknown; present?: unknown };
    if (typeof m.breath !== "number" || !Number.isFinite(m.breath)) return null;
    const motion = typeof m.motion === "number" ? m.motion : 0;
    return { t: now, v: m.breath, present: m.present !== false, moving: motion > motionLimit };
  } catch {
    return null;
  }
}
