"use client";

import { useEffect, useState } from "react";
import { readLocal, saveLocal } from "@/lib/storage";
import { useSession } from "@/features/session/store";

// Bump the version when the disclaimer changes in a way people should see again.
const KEY = "safety_notice_v1";

/**
 * A one-time, non-blocking note on first use: Asha is not a medical device or an emergency
 * service. It never covers the screen, so eye-gaze and switch users are not trapped behind it.
 */
export function SafetyNotice({ role }: { role: "patient" | "caregiver" }) {
  const [show, setShow] = useState(false);
  const bn = useSession((s) => s.settings.language) === "bn";
  useEffect(() => {
    setShow(!readLocal<{ at?: number } | null>(KEY, null)?.at);
  }, []);
  if (!show) return null;
  const dismiss = () => {
    saveLocal(KEY, { at: Date.now() });
    setShow(false);
  };
  return (
    <section
      aria-label="Before you start"
      className="mb-6 flex flex-col gap-3 rounded-2xl border border-line bg-canvas px-5 py-4 sm:flex-row sm:items-center"
    >
      <p className="flex-1 text-sm text-ink">
        {bn
          ? "আশা আপনাকে কথা বলতে ও দিন সামলাতে সাহায্য করে। এটি কোনো চিকিৎসা যন্ত্র বা জরুরি সেবা নয়: বিপদ মনে হলে ৯৯৯-এ কল করুন।"
          : role === "patient"
          ? "Asha helps you communicate and look after your day. It is not a medical device and not an emergency service: if you may be in danger, call your local emergency number."
          : "Asha helps you stay in touch with the person you care for. Notifications can be late, so keep a backup way to be reached. Asha is not a medical device or an emergency service."}{" "}
        <a href="/disclaimer" className="text-brand underline">
          {bn ? "বিস্তারিত পড়ুন" : "Read the disclaimer"}
        </a>
      </p>
      <button
        type="button"
        onClick={dismiss}
        className="h-11 shrink-0 rounded-xl bg-brand px-5 text-sm font-medium text-on-brand hover:bg-brand-hover"
      >
        {bn ? "বুঝেছি" : "I understand"}
      </button>
    </section>
  );
}
