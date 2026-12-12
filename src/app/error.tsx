"use client";

import Link from "next/link";
import { useEffect } from "react";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error && "digest" in error ? String((error as Error & { digest?: string }).digest || "") : "";
  useEffect(() => {
    // Name and reference only: no message text, which could contain what someone typed.
    console.error("asha page error", error instanceof Error ? error.name : typeof error, digest);
  }, [error, digest]);
  return (
    <main className="flex min-h-[70vh] items-center bg-wash">
      <div role="alert" className="mx-auto w-full max-w-xl px-4 py-20 sm:px-8">
        <h1 className="text-2xl font-semibold text-heading">Something went wrong on this screen</h1>
        <p className="mt-3 text-ink">
          Your saved settings and records are safe on this device. Try again, or go back to the home screen.
        </p>
        <p className="mt-3 text-sm text-muted">
          If you need help now, use your usual way to call your caregiver. Asha is not an emergency service.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <button type="button" onClick={() => retry()} className="rounded-xl bg-brand px-5 py-3 font-medium text-on-brand hover:bg-brand-hover">
            Try again
          </button>
          <Link href="/dashboard/patient" className="rounded-xl border border-line bg-canvas px-5 py-3 font-medium text-ink hover:border-brand">
            Home screen
          </Link>
        </div>
        {digest && <p className="mt-8 text-xs text-muted">Reference {digest}</p>}
      </div>
    </main>
  );
}
