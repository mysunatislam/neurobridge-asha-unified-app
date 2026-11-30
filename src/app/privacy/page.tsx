import type { Metadata } from "next";
import Link from "next/link";
import { CONTACT_EMAIL, LegalPage, LegalSection } from "@/components/legal/LegalPage";

export const metadata: Metadata = {
  title: "Privacy · Asha",
  description: "What Asha keeps on your device, what it sends, to whom, for how long, and how to delete it.",
  alternates: { canonical: "/privacy" },
};

export default function PrivacyPage() {
  return (
    <LegalPage
      current="/privacy"
      title="Privacy"
      intro="Asha is built so that most of what it does happens on your own device. This page explains, in plain words, what stays on the device, what leaves it, who receives it and how long it is kept."
    >
      <LegalSection title="The short version">
        <ul>
          <li>Camera and microphone are processed on your device. Video frames, photos and recordings are never uploaded or stored by Asha.</li>
          <li>You do not need an account. Asha does not ask for your name, email or phone number to use it.</li>
          <li>Text is sent to an AI service only after you turn on cloud assistance, and only the message you send.</li>
          <li>A caregiver sees your requests only after you link with them using a private link or code.</li>
          <li>We do not sell data or show ads. We count page visits without cookies, and the counts cannot identify you.</li>
        </ul>
      </LegalSection>

      <LegalSection title="What stays on your device">
        <p>
          Eye, face, hand, movement, posture and breathing tracking run in your browser with on-device models. Your
          calibration, settings, meal log, movement history and Everyday records are saved in this browser&apos;s
          storage. Everyday records can be locked in an encrypted vault (AES-GCM, with a key derived from a passphrase
          that is never stored). Clearing the browser&apos;s site data deletes them.
        </p>
      </LegalSection>

      <LegalSection title="What leaves your device, and to whom">
        <ul>
          <li>
            <strong>Talk to Asha (cloud assistance, off by default).</strong> The message you send, and the short context
            you choose to include, goes to our server and then to an AI provider to write a reply: MAIRA by Gigalogy
            first, and Google Gemini as a backup. A check for urgent symptoms runs before any AI model. We do not keep
            the message after the reply; the providers handle it under their own terms.
          </li>
          <li>
            <strong>App guide search.</strong> When you ask how Asha works, the question text is used to search Asha&apos;s
            public guides (hosted on Supabase). It is not stored.
          </li>
          <li>
            <strong>Care link.</strong> When you link with a caregiver, the requests you send them (for example
            &quot;water&quot; or &quot;pain&quot;), their replies, and the device&apos;s notification address are kept on our
            server (Vercel) so both of you can see them. A care session expires after 7 days and is deleted by a daily
            clean-up.
          </li>
          <li>
            <strong>Clinic sharing.</strong> Records are shared with a clinic only when you pick them and confirm. You can
            revoke sharing at any time, which deletes our copies; copies a clinician already exported cannot be recalled.
            Shared records are deleted after 30 days.
          </li>
          <li>
            <strong>Weather for Health outlook.</strong> If you allow location, your browser asks Open-Meteo for local
            weather directly. Your location is not sent to our server.
          </li>
          <li>
            <strong>Visit counts.</strong> To learn which screens help people, we use Vercel Web Analytics. It sets no
            cookies and stores no IP address. It receives only the page path (with link codes and patient ids
            removed), the referring site, and the browser, device type and country. Nothing you type, say or record is
            included.
          </li>
          <li>
            <strong>Speech input.</strong> If you use the browser&apos;s own speech recognition, your browser may send audio
            to its maker (for example Google or Apple). Asha tells you before it starts.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="Security">
        <p>
          Connections use HTTPS. Care and clinic links work like passwords: the server keeps only a hash of each token,
          and anyone with the full link can open it, so share it only with people you trust. Requests are rate-limited to
          prevent abuse. Our host keeps short-lived technical logs of requests and errors so we can fix problems; our
          code never writes what you type into them. No system is perfectly secure; tell us at once if you think a link has leaked and we will
          revoke it.
        </p>
      </LegalSection>

      <LegalSection title="Your choices">
        <ul>
          <li>Turn cloud assistance off at any time in Settings. Asha then answers only from its built-in guide.</li>
          <li>Unlink a caregiver, or revoke clinic sharing, at any time.</li>
          <li>Export or delete your meal log and Everyday records from inside the app.</li>
          <li>
            Ask us to delete anything held on our server: email{" "}
            <a className="text-brand underline" href={`mailto:${CONTACT_EMAIL}`}>
              {CONTACT_EMAIL}
            </a>{" "}
            with the date you linked. We reply within 30 days.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="Children">
        <p>
          Asha can be used with a child when a parent or guardian sets it up and stays involved. We do not knowingly
          collect information from children without that involvement.
        </p>
      </LegalSection>

      <LegalSection title="Changes">
        <p>
          If this page changes in a way that affects what is shared, we will say so inside the app before it takes
          effect. See also the <Link className="text-brand underline" href="/terms">Terms</Link> and the{" "}
          <Link className="text-brand underline" href="/disclaimer">Medical disclaimer</Link>.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
