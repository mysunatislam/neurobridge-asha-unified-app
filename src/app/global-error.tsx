"use client";

// Replaces the root layout when it fails, so it carries its own document and plain inline styles.
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif", background: "#f6f8fb", color: "#172b4d" }}>
        <title>Asha</title>
        <main role="alert" style={{ maxWidth: 560, margin: "0 auto", padding: "96px 24px" }}>
          <h1 style={{ fontSize: 26, color: "#15345b", margin: 0 }}>Asha couldn&apos;t open</h1>
          <p style={{ marginTop: 12, lineHeight: 1.5 }}>
            Your saved settings and records are safe on this device. Please try again in a moment.
          </p>
          <p style={{ marginTop: 12, fontSize: 14, color: "#64748b" }}>
            Asha is not an emergency service. If someone may be in danger, call your local emergency number.
          </p>
          <button
            type="button"
            onClick={() => retry()}
            style={{ marginTop: 24, background: "#2563eb", color: "#fff", border: 0, borderRadius: 12, padding: "12px 20px", fontSize: 16, cursor: "pointer" }}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
