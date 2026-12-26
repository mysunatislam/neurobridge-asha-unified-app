"use client";

import { useEffect, useSyncExternalStore } from "react";
import { api } from "@/lib/api";

/** Who can answer right now. "guide": Asha's AI can't be reached, so its own guide answers. */
export type AiState = "checking" | "online" | "backup" | "guide" | "offline";

const RECHECK_MS = 60000;
let state: AiState = "checking";
const listeners = new Set<() => void>();
const set = (next: AiState) => {
  if (next === state) return;
  state = next;
  listeners.forEach((l) => l());
};

/** A real reply is the best evidence there is, so it always updates the status. */
export function noteAnswer(by: "maira" | "backup" | "guide") {
  set(by === "maira" ? "online" : by === "backup" ? "backup" : navigator.onLine ? "guide" : "offline");
}

let asking: Promise<void> | null = null;
/** Asks the server whether its AI service accepts it. Sends nothing about the person. */
export function checkAi() {
  if (!navigator.onLine) return set("offline");
  asking ??= api<{ ai?: { status?: string } }>("health", { check: "ai" })
    .then(({ ai }) => set(ai?.status === "online" ? "online" : ai?.status === "backup" ? "backup" : "guide"))
    .catch(() => set(navigator.onLine ? "guide" : "offline"))
    .finally(() => {
      asking = null;
    });
}

/** The current state, checked when shown, when the network changes, and every minute while it is down. */
export function useAiStatus(on: boolean) {
  const now = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => "checking" as AiState,
  );
  useEffect(() => {
    if (!on) return;
    checkAi();
    const timer = setInterval(() => {
      if (state !== "online") checkAi();
    }, RECHECK_MS);
    addEventListener("online", checkAi);
    addEventListener("offline", checkAi);
    return () => {
      clearInterval(timer);
      removeEventListener("online", checkAi);
      removeEventListener("offline", checkAi);
    };
  }, [on]);
  return now;
}
