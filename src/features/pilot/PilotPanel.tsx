"use client";

import { useEffect, useState } from "react";
import { Panel } from "@/components/dashboard/Panel";
import { Switch } from "@/components/dashboard/Switch";
import { Button } from "@/components/ui/Button";
import { clearPilotLog, onPilotChange, pilotConsent, pilotEntries, pilotExport, setPilotConsent, type PilotConsent } from "./log";

const field = "mt-1 block h-11 w-full rounded-xl border border-line bg-white px-3";

/** Settings panel: opt in to the numbers-only pilot log, download it, or delete it. */
export function PilotPanel() {
  const [consent, setConsent] = useState<PilotConsent>({ on: false, at: null, participant: "" });
  const [count, setCount] = useState(0);

  useEffect(() => {
    const load = () => {
      setConsent(pilotConsent());
      setCount(pilotEntries().length);
    };
    load();
    return onPilotChange(load);
  }, []);

  const download = () => {
    const blob = new Blob([JSON.stringify(pilotExport(), null, 1)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `asha-pilot-${consent.participant || "log"}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <Panel title="Help improve accuracy (pilot)" className="lg:col-span-2">
      <p className="text-sm text-muted">
        For people taking part in an Asha pilot. When this is on, Asha keeps a few numbers on this device: how well eye calibration went, what the camera counted next to what you
        corrected, and which suggestion you kept. It never keeps video, photos, what you type or say, or your name. Nothing is sent; you download the file and give it to the pilot team.
      </p>
      <div className="mt-2 divide-y divide-line" data-testid="pilot-panel">
        <Switch checked={consent.on} onChange={(on) => setPilotConsent(on)} label="Keep the pilot log" description={consent.on && consent.at ? `On since ${new Date(consent.at).toLocaleDateString()}` : "Off"} />
      </div>
      <label className="mt-3 block text-sm font-medium text-ink">
        Pilot code <span className="font-normal text-muted">(given by the pilot team, e.g. P07; not your name)</span>
        <input className={field} value={consent.participant} maxLength={12} onChange={(e) => setPilotConsent(consent.on, e.target.value)} data-testid="pilot-code" />
      </label>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <span className="text-sm text-muted" data-testid="pilot-count">
          {count} {count === 1 ? "entry" : "entries"} kept
        </span>
        <Button variant="secondary" size="sm" disabled={!count} onClick={download}>
          Download the log
        </Button>
        <Button variant="secondary" size="sm" disabled={!count} onClick={clearPilotLog}>
          Delete the log
        </Button>
      </div>
    </Panel>
  );
}
