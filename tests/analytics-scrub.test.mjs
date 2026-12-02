import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The scrubber is tiny and has no imports beyond types, so test its exact source logic.
const src = readFileSync(new URL("../src/components/SiteAnalytics.tsx", import.meta.url), "utf8");
const body = src.match(/export function scrubAnalyticsUrl\(raw: string\): string \{([\s\S]*?)\n\}/)[1];
const scrub = new Function("raw", body);

test("analytics urls drop query strings and hashes", () => {
  assert.equal(scrub("https://a.app/dashboard/link?x=1#token=secret"), "https://a.app/dashboard/link");
  assert.equal(scrub("https://a.app/?role=patient"), "https://a.app/");
});

test("analytics urls hide patient ids", () => {
  assert.equal(scrub("https://a.app/dashboard/caregiver/patients/abc123"), "https://a.app/dashboard/caregiver/patients/[id]");
  assert.equal(scrub("https://a.app/dashboard/caregiver/patients/new"), "https://a.app/dashboard/caregiver/patients/new");
  assert.equal(scrub("https://a.app/x/0123456789abcdef01234567/y"), "https://a.app/x/[id]/y");
});
