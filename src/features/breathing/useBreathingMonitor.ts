"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePerception } from "@/features/perception/PerceptionProvider";
import { sendRequest } from "@/features/requests/send";
import { useSession } from "@/features/session/store";
import type { FrameLandmarks } from "@/lib/engine/types";
import { readLocal, saveLocal } from "@/lib/storage";
import { BREATHING_DEFAULTS, BreathingMonitor } from "./engine.js";
import { CameraBreathingSource, RoomSensorSource, type BreathingSource, type Region } from "./sources";

export type BreathingSettings = { slowAt: number; fastAt: number; pauseS: number; stillnessMin: number };
export const DEFAULT_SETTINGS: BreathingSettings = {
  slowAt: BREATHING_DEFAULTS.slowAt,
  fastAt: BREATHING_DEFAULTS.fastAt,
  pauseS: BREATHING_DEFAULTS.pauseS,
  stillnessMin: BREATHING_DEFAULTS.stillnessMin,
};

export type BreathingAlert = { kind: "pause" | "slow" | "fast" | "stillness"; since: number; text: string };
export type BreathingState = {
  status: "waiting" | "settling" | "reading" | "unclear" | "moving" | "away" | "paused";
  rate: number | null;
  confidence: number;
  band: "slow" | "low" | "normal" | "raised" | "fast" | null;
  waveform: number[];
  secondsSinceBreath: number | null;
  stillMinutes: number | null;
  alerts: BreathingAlert[];
  reason: string;
};
export type SentAlert = { kind: BreathingAlert["kind"]; text: string; at: number; delivery: "sent" | "local" | "failed" };

/** Latest reading for the caregiver heartbeat (read by SignalTriggers). */
export const breathingLatest: { rate: number | null; status: string | null; at: number } = { rate: null, status: null, at: 0 };

const SETTINGS_KEY = "breathing_settings";

/**
 * Runs the breathing monitor while the page that uses it is open: one source (the camera by
 * default), updates twice a second, and sends each new alert to the linked caregiver.
 */
export function useBreathingMonitor() {
  const { instance, state: camera } = usePerception();
  const cred = useSession((s) => s.patient);
  const [settings, setSettingsState] = useState<BreathingSettings>(DEFAULT_SETTINGS);
  const [state, setState] = useState<BreathingState | null>(null);
  const [region, setRegion] = useState<Region | null>(null);
  const [sent, setSent] = useState<SentAlert[]>([]);
  const [sensorUrl, setSensorUrl] = useState<string | null>(null);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const monitor = useRef<BreathingMonitor | null>(null);
  const credRef = useRef(cred);
  credRef.current = cred;

  useEffect(() => {
    setSettingsState({ ...DEFAULT_SETTINGS, ...readLocal<Partial<BreathingSettings>>(SETTINGS_KEY, {}) });
  }, []);
  const setSettings = useCallback((s: BreathingSettings) => {
    setSettingsState(s);
    saveLocal(SETTINGS_KEY, s);
    monitor.current?.configure(s);
  }, []);

  const deliver = useCallback(async (kind: BreathingAlert["kind"], text: string) => {
    const at = Date.now();
    const c = credRef.current;
    if (!c) return setSent((l) => [{ kind, text, at, delivery: "local" as const }, ...l].slice(0, 20));
    try {
      await sendRequest(c, kind === "stillness" ? "stillness" : "breathing", "monitor", text, true);
      setSent((l) => [{ kind, text, at, delivery: "sent" as const }, ...l].slice(0, 20));
    } catch {
      setSent((l) => [{ kind, text, at, delivery: "failed" as const }, ...l].slice(0, 20));
    }
  }, []);

  const live = camera === "on" || !!sensorUrl;
  useEffect(() => {
    if (!live) {
      setState(null);
      setRegion(null);
      return;
    }
    const p = instance();
    const m = new BreathingMonitor({ ...readLocal<Partial<BreathingSettings>>(SETTINGS_KEY, {}) });
    monitor.current = m;
    let source: BreathingSource;
    if (sensorUrl) source = new RoomSensorSource(sensorUrl);
    else {
      source = new CameraBreathingSource(
        () => p?.stream,
        (fn) => {
          const h = (e: Event) => fn((e as CustomEvent<FrameLandmarks>).detail);
          p?.addEventListener("landmarks", h);
          return () => p?.removeEventListener("landmarks", h);
        },
      );
    }
    setSourceError(null);
    let stopped = false;
    Promise.resolve(source.start((s) => m.push(s), (t) => m.markMoved(t))).catch((e: Error) => !stopped && setSourceError(e.message));
    const id = setInterval(() => {
      const { state: st, events } = m.update(performance.now());
      setState(st as BreathingState);
      setRegion(source.region?.() ?? null);
      breathingLatest.rate = st.rate;
      breathingLatest.status = st.status;
      breathingLatest.at = Date.now();
      for (const e of events) void deliver(e.kind as BreathingAlert["kind"], e.text);
    }, 500);
    return () => {
      stopped = true;
      clearInterval(id);
      source.stop();
      monitor.current = null;
      breathingLatest.rate = null;
      breathingLatest.status = null;
    };
  }, [live, instance, sensorUrl, deliver]);

  return { state, region, settings, setSettings, sent, linked: !!cred, sensorUrl, setSensorUrl, sourceError, live };
}
