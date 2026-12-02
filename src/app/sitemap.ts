import type { MetadataRoute } from "next";

const SITE = "https://neurobridge-asha-live.vercel.app";

export default function sitemap(): MetadataRoute.Sitemap {
  const updated = new Date("2026-11-30");
  return [
    { url: `${SITE}/`, lastModified: updated, changeFrequency: "weekly", priority: 1 },
    { url: `${SITE}/ai`, lastModified: updated, changeFrequency: "monthly", priority: 0.6 },
    { url: `${SITE}/privacy`, lastModified: updated, changeFrequency: "yearly", priority: 0.4 },
    { url: `${SITE}/terms`, lastModified: updated, changeFrequency: "yearly", priority: 0.3 },
    { url: `${SITE}/disclaimer`, lastModified: updated, changeFrequency: "yearly", priority: 0.4 },
  ];
}
