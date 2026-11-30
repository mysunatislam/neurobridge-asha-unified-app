import Link from "next/link";

export const LEGAL_UPDATED = "30 November 2026";
export const CONTACT_EMAIL = "mysunatislam@gmail.com";

const LEGAL_LINKS = [
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "/disclaimer", label: "Medical disclaimer" },
];

/** One calm reading column shared by the privacy, terms and disclaimer pages. */
export function LegalPage({
  title,
  intro,
  current,
  children,
}: {
  title: string;
  intro: string;
  current: string;
  children: React.ReactNode;
}) {
  return (
    <main className="min-h-screen bg-wash pb-20">
      <div className="mx-auto w-full max-w-3xl px-4 pt-12 sm:px-8">
        <Link href="/" className="text-sm text-muted hover:text-ink">
          ← Asha
        </Link>
        <h1 className="mt-6 text-3xl font-semibold text-heading">{title}</h1>
        <p className="mt-2 text-sm text-muted">Last updated {LEGAL_UPDATED}</p>
        <p className="mt-4 text-ink">{intro}</p>
        <div className="mt-4 rounded-2xl border border-line bg-canvas px-5 py-4 text-sm text-ink">
          Asha is not an emergency service. If someone may be in danger, call
          your local emergency number (999 in Bangladesh) or go to the nearest
          hospital.
        </div>
        {children}
        <nav aria-label="Legal" className="mt-16 flex flex-wrap gap-x-6 gap-y-2 border-t border-line pt-6 text-sm">
          {LEGAL_LINKS.map((l) =>
            l.href === current ? (
              <span key={l.href} aria-current="page" className="font-medium text-ink">
                {l.label}
              </span>
            ) : (
              <Link key={l.href} href={l.href} className="text-muted hover:text-ink">
                {l.label}
              </Link>
            ),
          )}
          <a href={`mailto:${CONTACT_EMAIL}`} className="text-muted hover:text-ink">
            Contact
          </a>
        </nav>
      </div>
    </main>
  );
}

export function LegalSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-12">
      <h2 className="text-lg font-semibold text-heading">{title}</h2>
      <div className="mt-3 space-y-3 text-ink [&_li]:mt-1.5 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5">
        {children}
      </div>
    </section>
  );
}
