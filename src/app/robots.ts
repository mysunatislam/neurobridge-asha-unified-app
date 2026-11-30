import type { MetadataRoute } from "next";

const SITE = "https://neurobridge-asha-live.vercel.app";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/ai", "/privacy", "/terms", "/disclaimer"],
        // Private app screens and care links are not for search engines.
        disallow: ["/api/", "/dashboard/", "/assistive.html", "/everyday.html"],
      },
    ],
    sitemap: `${SITE}/sitemap.xml`,
  };
}
