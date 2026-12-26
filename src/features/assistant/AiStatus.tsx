"use client";

import { cn } from "@/lib/cn";
import { useAiStatus } from "./ai-connection";
import type { AiState } from "./ai-connection";

const TEXT: Record<AiState, string> = {
  checking: "Checking Asha’s AI…",
  online: "Asha’s AI is connected.",
  backup: "Asha’s AI is connected through its backup service.",
  guide: "Asha’s AI can’t be reached. Asha answers from its own guide and keeps trying.",
  offline: "No internet. Asha answers from its own guide on this device.",
};

/** One line that always says who is answering. */
export function AiStatus({ cloud, className }: { cloud: boolean; className?: string }) {
  const state = useAiStatus(cloud);
  const shown = cloud ? state : "off";
  return (
    <p role="status" className={cn("flex items-center gap-2 text-sm text-muted", className)} data-testid="ai-status" data-state={shown}>
      <span aria-hidden="true" className={cn("size-2.5 shrink-0 rounded-full", shown === "online" || shown === "backup" ? "bg-good" : shown === "guide" || shown === "offline" ? "bg-warn" : "bg-line")} />
      {shown === "off" ? "Cloud assistance is off. Asha answers from its own guide on this device." : TEXT[shown]}
    </p>
  );
}
