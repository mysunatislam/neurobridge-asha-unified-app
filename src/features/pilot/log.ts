// Pilot accuracy log. Off unless the person (or their caregiver) turns it on in Settings.
// It keeps numbers only, on this device: calibration results, what the camera counted against what
// the person corrected, which suggestion was kept. No video, photos, words typed or spoken, names or
// link codes. Nothing is uploaded; the person downloads the file and gives it to the pilot team.
import { readLocal, removeLocal, saveLocal } from "@/lib/storage";
import { cleanPilotData } from "./clean.js";

export const PILOT_LOG_VERSION = "asha-pilot-log/1";
const CONSENT_KEY = "pilot_consent_v1";
const LOG_KEY = "pilot_log_v1";
export const PILOT_LOG_MAX = 5000;

export type PilotKind = "gaze_check" | "gaze_pick" | "move_set" | "food_pick" | "request";
type Value = string | number | boolean | null;
export type PilotEntry = { t: string; kind: PilotKind } & Record<string, Value>;
export type PilotConsent = { on: boolean; at: string | null; participant: string };

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((f) => f());
export function onPilotChange(f: () => void) {
  listeners.add(f);
  return () => void listeners.delete(f);
}

export function pilotConsent(): PilotConsent {
  return readLocal<PilotConsent>(CONSENT_KEY, { on: false, at: null, participant: "" });
}

/** `participant` is a pilot code such as "P07", never a name. */
export function setPilotConsent(on: boolean, participant = pilotConsent().participant) {
  const code = participant.trim().slice(0, 12).replace(/[^A-Za-z0-9_-]/g, "");
  saveLocal(CONSENT_KEY, { on, at: on ? new Date().toISOString() : null, participant: code });
  notify();
}

export function pilotEntries(): PilotEntry[] {
  const v = readLocal<PilotEntry[]>(LOG_KEY, []);
  return Array.isArray(v) ? v : [];
}

/** Record one numbers-only entry, if the pilot log is on. Returns whether it was kept. */
export function pilotLog(kind: PilotKind, data: Record<string, unknown> = {}): boolean {
  if (typeof window === "undefined" || !pilotConsent().on) return false;
  const entries = pilotEntries();
  entries.push({ ...(cleanPilotData(data) as Record<string, Value>), t: new Date().toISOString(), kind });
  saveLocal(LOG_KEY, entries.slice(-PILOT_LOG_MAX));
  notify();
  return true;
}

export function clearPilotLog() {
  removeLocal(LOG_KEY);
  notify();
}

/** The file the person hands to the pilot team. */
export function pilotExport() {
  const c = pilotConsent();
  return { version: PILOT_LOG_VERSION, participant: c.participant || null, consentAt: c.at, exportedAt: new Date().toISOString(), entries: pilotEntries() };
}
