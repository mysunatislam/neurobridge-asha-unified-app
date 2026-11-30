import type { Metadata } from "next";
import Link from "next/link";
import { CONTACT_EMAIL, LegalPage, LegalSection } from "@/components/legal/LegalPage";

export const metadata: Metadata = {
  title: "Terms · Asha",
  description: "The terms for using Asha, in plain words.",
  alternates: { canonical: "/terms" },
};

export default function TermsPage() {
  return (
    <LegalPage
      current="/terms"
      title="Terms of use"
      intro="By using Asha you agree to these terms. They are written to be read, not skimmed past; if anything is unclear, ask us."
    >
      <LegalSection title="What Asha is">
        <p>
          Asha is an assistive communication and everyday-wellbeing app. It helps people with limited speech or movement
          express needs with their eyes, face, hands or voice, and keeps the people who care for them informed. It also
          offers guided movement, meal logging and general wellbeing information.
        </p>
        <p>
          Asha is not a medical device and does not diagnose, treat or monitor any condition. Read the{" "}
          <Link className="text-brand underline" href="/disclaimer">Medical disclaimer</Link> before relying on it for
          anything related to health.
        </p>
      </LegalSection>

      <LegalSection title="Using Asha well">
        <ul>
          <li>Keep your care and clinic links private. Anyone with a full link can act with it.</li>
          <li>Do not use Asha to harm, harass or monitor anyone without their knowledge.</li>
          <li>Do not try to break, overload or get around the limits of the service.</li>
          <li>If you set Asha up for someone else, do it with their agreement, or as their parent, guardian or carer.</li>
        </ul>
      </LegalSection>

      <LegalSection title="Notifications and availability">
        <p>
          Caregiver notifications depend on the phone, the browser, the network and the notification service. They can
          be late or not arrive at all. Do not rely on Asha as the only way to call for help, and agree a backup plan with
          your caregiver.
        </p>
        <p>
          We work to keep Asha available, but it is provided as it is, and it may change, pause or stop. Features marked
          experimental may be wrong more often.
        </p>
      </LegalSection>

      <LegalSection title="AI replies">
        <p>
          Replies from Talk to Asha are written by AI models and can be wrong, incomplete or out of date. Check anything
          important with a qualified person. Turning cloud assistance on is your choice and can be undone at any time.
        </p>
      </LegalSection>

      <LegalSection title="Your content">
        <p>
          What you create in Asha stays yours. You let us process it only to run the features you use, as described in
          the <Link className="text-brand underline" href="/privacy">Privacy</Link> page.
        </p>
      </LegalSection>

      <LegalSection title="Responsibility">
        <p>
          To the extent the law allows, the Asha team is not responsible for loss or harm that comes from relying on the
          app instead of professional care or emergency services, or from notifications that are delayed or missed.
          Nothing in these terms limits rights you have under the consumer law where you live.
        </p>
      </LegalSection>

      <LegalSection title="Contact and changes">
        <p>
          Questions or complaints:{" "}
          <a className="text-brand underline" href={`mailto:${CONTACT_EMAIL}`}>
            {CONTACT_EMAIL}
          </a>
          . If these terms change in an important way we will say so inside the app first.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
