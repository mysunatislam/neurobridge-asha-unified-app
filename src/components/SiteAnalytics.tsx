"use client";

import { Analytics, type BeforeSendEvent } from "@vercel/analytics/next";

/**
 * Cookieless page counts (Vercel Web Analytics). Only the page path is sent: query strings and
 * hashes (where care and clinic link codes live) are removed, and per-patient ids are replaced
 * by a placeholder, so no person can be told apart from the counts.
 */
export function scrubAnalyticsUrl(raw: string): string {
  const url = new URL(raw);
  const path = url.pathname
    .replace(/\/patients\/(?!new(\/|$))[^/]+/, "/patients/[id]")
    .replace(/\/[a-f0-9]{24,}(?=\/|$)/gi, "/[id]");
  return url.origin + path;
}

function beforeSend(event: BeforeSendEvent) {
  try {
    return { ...event, url: scrubAnalyticsUrl(event.url) };
  } catch {
    return null;
  }
}

export function SiteAnalytics() {
  return <Analytics beforeSend={beforeSend} />;
}
