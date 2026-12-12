import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Page not found · Asha" };

export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center bg-wash">
      <div className="mx-auto w-full max-w-xl px-4 py-20 sm:px-8">
        <p className="text-sm text-muted">404</p>
        <h1 className="mt-2 text-3xl font-semibold text-heading">This page isn&apos;t here</h1>
        <p className="mt-3 text-ink">
          The link may be old or mistyped. If someone sent you a care link, ask them to send it again.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/dashboard/patient" className="rounded-xl bg-brand px-5 py-3 font-medium text-white hover:bg-brand-hover">
            Open Asha
          </Link>
          <Link href="/" className="rounded-xl border border-line bg-canvas px-5 py-3 font-medium text-ink hover:border-brand">
            About Asha
          </Link>
        </div>
      </div>
    </main>
  );
}
