"use client";

import { useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/dashboard/PageHeader";
import { Panel } from "@/components/dashboard/Panel";
import { Sparkline } from "@/components/dashboard/Sparkline";
import { StatusPill, type Tone } from "@/components/dashboard/StatusPill";
import { Button } from "@/components/ui/Button";
import { DEFAULT_SETTINGS, useBreathingMonitor, type BreathingSettings, type BreathingState } from "@/features/breathing/useBreathingMonitor";
import type { Region } from "@/features/breathing/sources";
import { CameraView } from "@/features/perception/CameraView";
import { useActiveModule, usePerception } from "@/features/perception/PerceptionProvider";

const BAND_TEXT: Record<string, string> = {
  slow: "Slow",
  low: "Below the usual range",
  normal: "Within the usual range (12–20)",
  raised: "Above the usual range",
  fast: "Fast",
};

function statusPill(s: BreathingState | null): { tone: Tone; text: string } {
  if (!s) return { tone: "neutral", text: "Not monitoring" };
  if (s.alerts.length) return { tone: "alert", text: "Alert" };
  switch (s.status) {
    case "reading":
      return { tone: s.band === "normal" ? "good" : "warn", text: "Monitoring" };
    case "moving":
      return { tone: "neutral", text: "Movement" };
    case "away":
      return { tone: "neutral", text: "No one in view" };
    case "unclear":
      return { tone: "warn", text: "Signal unclear" };
    default:
      return { tone: "neutral", text: "Settling" };
  }
}

/** Outline of the region being read, mapped onto the cropped, mirrored camera preview. */
function RegionOutline({ region }: { region: Region | null }) {
  const box = useRef<HTMLDivElement>(null);
  const { instance, mirrored } = usePerception();
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const video = (instance() as unknown as { video?: HTMLVideoElement } | null)?.video;
  const vw = video?.videoWidth || 640, vh = video?.videoHeight || 480;
  const scale = Math.max(size.w / vw, size.h / vh);
  const dw = vw * scale, dh = vh * scale;
  const ox = (size.w - dw) / 2, oy = (size.h - dh) / 2;
  return (
    <div ref={box} className="pointer-events-none absolute inset-0">
      {region && size.w > 0 && (
        <div
          className="absolute rounded-lg border-2 border-white/80"
          style={{
            left: ox + (mirrored ? 1 - region.x - region.w : region.x) * dw,
            top: oy + region.y * dh,
            width: region.w * dw,
            height: region.h * dh,
          }}
        />
      )}
    </div>
  );
}

function SettingsForm({ value, onSave, onCancel }: { value: BreathingSettings; onSave: (s: BreathingSettings) => void; onCancel: () => void }) {
  const [v, setV] = useState(value);
  const field = (key: keyof BreathingSettings, label: string, unit: string, min: number, max: number) => (
    <label className="flex items-center justify-between gap-4 py-2 text-sm">
      <span className="text-ink">{label}</span>
      <span className="flex items-center gap-2 text-muted">
        <input
          type="number"
          min={min}
          max={max}
          value={v[key]}
          onChange={(e) => setV({ ...v, [key]: Math.min(max, Math.max(min, Number(e.target.value) || min)) })}
          className="h-9 w-20 rounded-lg px-2 text-right text-ink ring-1 ring-line"
        />
        {unit}
      </span>
    </label>
  );
  return (
    <div>
      <div className="divide-y divide-line">
        {field("slowAt", "Slow at or below", "/min", 4, 11)}
        {field("fastAt", "Fast at or above", "/min", 21, 40)}
        {field("pauseS", "Pause after", "seconds", 10, 60)}
        {field("stillnessMin", "No movement for", "minutes", 1, 480)}
      </div>
      <div className="mt-3 flex gap-2">
        <Button size="sm" onClick={() => onSave(v)}>
          Save
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setV(DEFAULT_SETTINGS)}>
          Defaults
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export default function BreathingPage() {
  useActiveModule("breathing");
  const { state, region, settings, setSettings, sent, linked, sensorUrl, setSensorUrl, sourceError } = useBreathingMonitor();
  const [editing, setEditing] = useState(false);
  const [url, setUrl] = useState("");
  const pill = statusPill(state);
  const alert = state?.alerts[0];
  const showRate = state?.status === "reading" && state.rate != null;

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Breathing" description="Contactless breathing rate from the camera, with alerts to your caregiver. An estimate for awareness, not a medical device." />

      {alert && (
        <div role="alert" className="mb-6 rounded-2xl bg-red-50 p-4 text-red-900 ring-1 ring-red-200">
          <p className="font-semibold">{alert.kind === "stillness" ? "Long time without movement" : "Breathing alert"}</p>
          <p className="mt-1 text-sm">{alert.text}</p>
          <p className="mt-1 text-xs text-red-800">{linked ? (sent[0]?.delivery === "failed" ? "Couldn’t reach the caregiver. Asha will keep trying with new alerts." : "Your caregiver has been notified.") : "No caregiver is linked, so this alert shows on this screen only."}</p>
        </div>
      )}

      <div className="relative">
        <CameraView offMessage="Start the camera and sit or lie so your shoulders and chest are in view. Video never leaves this device.">
          {!sensorUrl && <RegionOutline region={region} />}
        </CameraView>
      </div>

      <section className="mt-6 rounded-2xl bg-white p-5 ring-1 ring-line">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm text-muted">Breathing rate</p>
            <p className="mt-1 text-4xl font-semibold tabular-nums text-ink">
              {showRate ? state!.rate : "—"}
              <span className="ml-1 text-base font-normal text-muted">breaths/min</span>
            </p>
            <p className="mt-1 text-sm text-muted">{showRate && state!.band ? BAND_TEXT[state!.band] : state?.reason ?? "Start the camera to begin."}</p>
          </div>
          <StatusPill tone={pill.tone} pulse={pill.tone === "good"}>
            {pill.text}
          </StatusPill>
        </div>
        <div className="mt-4" aria-label="Breathing waveform, last 30 seconds">
          <Sparkline values={state?.waveform.filter((_, i) => i % 2 === 0) ?? []} height={88} />
        </div>
        <p className="mt-2 text-xs text-muted">
          Last 30 seconds{state && state.confidence > 0 ? ` · signal clarity ${Math.round(state.confidence * 100)}%` : ""}
          {state?.stillMinutes != null ? ` · still for ${state.stillMinutes < 1 ? "under a minute" : `${Math.floor(state.stillMinutes)} min`}` : ""}
          {sourceError ? ` · ${sourceError}` : ""}
        </p>
      </section>

      <h2 className="mt-8 text-base font-semibold text-ink">Caregiver alerts</h2>
      <section className="mt-2 rounded-2xl bg-white p-5 ring-1 ring-line">
        {editing ? (
          <SettingsForm
            value={settings}
            onCancel={() => setEditing(false)}
            onSave={(s) => {
              setSettings(s);
              setEditing(false);
            }}
          />
        ) : (
          <>
            <ul className="divide-y divide-line text-sm">
              <li className="py-2 text-ink">Slow: {settings.slowAt}/min or below for a full minute</li>
              <li className="py-2 text-ink">Fast: {settings.fastAt}/min or above for a full minute</li>
              <li className="py-2 text-ink">Pause: no clear breathing movement for {settings.pauseS} seconds</li>
              <li className="py-2 text-ink">Stillness: no body movement for {settings.stillnessMin} minutes</li>
            </ul>
            <div className="mt-3 flex items-center justify-between gap-4">
              <p className="text-xs text-muted">{linked ? "Alerts go to the linked caregiver’s dashboard and phone." : "Link a caregiver in Settings to send alerts. Until then they show here."}</p>
              <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
                Edit
              </Button>
            </div>
          </>
        )}
      </section>

      {sent.length > 0 && (
        <>
          <h2 className="mt-8 text-base font-semibold text-ink">Alerts this session</h2>
          <ul className="mt-2 divide-y divide-line rounded-2xl bg-white px-5 text-sm ring-1 ring-line">
            {sent.map((a) => (
              <li key={a.at + a.kind} className="flex items-center justify-between gap-3 py-2.5">
                <span className="text-ink">{a.text}</span>
                <span className="shrink-0 text-muted">
                  {new Date(a.at).toLocaleTimeString([], { timeStyle: "short" })} · {a.delivery === "sent" ? "sent" : a.delivery === "local" ? "this screen" : "not delivered"}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      <p className="mt-8 text-sm text-muted">Keep this page open on a screen near the bed. Asha reads breathing only while it is open, in steady light, with the shoulders and chest in view. Movement pauses the reading. Call emergency services if someone is struggling to breathe; don’t wait for an alert.</p>

      <details className="mt-4 rounded-2xl bg-wash p-4 text-sm text-muted">
        <summary className="cursor-pointer font-medium text-ink">How it works and what has been tested</summary>
        <div className="mt-3 space-y-2">
          <p>Asha watches a small box over the shoulders and upper chest. Each frame it compares the rows of that box with the last frame to measure tiny up-and-down movement, then filters it to the breathing range (6–60 breaths a minute). The rate needs about 15 seconds of stillness. Nothing is recorded or uploaded.</p>
          <p>Tested so far: the rate and alert logic on BIDMC, 53 public eight-minute breathing recordings of hospital patients with every breath marked by hand. The rate was within 2 breaths a minute of the hand count 87% of the time, with 0.14 false alerts an hour. Simulated 25-second pauses were caught every time on a clean signal, and 79% of the time with noise added. The camera step itself has not yet been checked against a chest belt, so treat readings as estimates until that pilot is done.</p>
          <p>Rate bands follow NEWS2: 12–20 is the usual adult resting range, and 8 or below or 25 or above is the red band. Alert limits can be changed above.</p>
        </div>
      </details>

      <details className="mt-3 rounded-2xl bg-wash p-4 text-sm text-muted">
        <summary className="cursor-pointer font-medium text-ink">Room sensor (planned)</summary>
        <div className="mt-3 space-y-3">
          <p>A small Wi-Fi sensor (ESP32) by the bed will be able to read breathing without a camera, even in the dark. It sends only a breathing signal to this page over the local network; the same alerts apply.</p>
          {sensorUrl ? (
            <div className="flex items-center justify-between gap-3">
              <span className="text-ink">Connected to {sensorUrl}</span>
              <Button size="sm" variant="ghost" onClick={() => setSensorUrl(null)}>
                Use the camera
              </Button>
            </div>
          ) : (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (/^wss?:\/\//.test(url)) setSensorUrl(url);
              }}
            >
              <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="ws://192.168.1.50:81/breath" className="h-9 min-w-0 flex-1 rounded-lg px-3 text-ink ring-1 ring-line" aria-label="Room sensor address" />
              <Button size="sm" variant="secondary" type="submit">
                Connect
              </Button>
            </form>
          )}
        </div>
      </details>
    </div>
  );
}
