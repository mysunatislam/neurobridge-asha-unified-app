import type { Metadata } from "next";
import { LegalPage, LegalSection } from "@/components/legal/LegalPage";

export const metadata: Metadata = {
  title: "Medical disclaimer · Asha",
  description: "What Asha's health features can and cannot do.",
  alternates: { canonical: "/disclaimer" },
};

export default function DisclaimerPage() {
  return (
    <LegalPage
      current="/disclaimer"
      title="Medical disclaimer"
      intro="Asha supports communication and everyday wellbeing. It does not replace a doctor, a therapist, a nurse or emergency services."
    >
      <LegalSection title="Not a medical device">
        <p>
          Asha has not been cleared or approved as a medical device by any regulator. It does not diagnose, treat, cure or
          prevent any disease, and its readings must not be used to make clinical decisions.
        </p>
      </LegalSection>

      <LegalSection title="What the camera features measure">
        <ul>
          <li>
            <strong>Breathing rate</strong> is estimated from small chest movements on camera. It is affected by light,
            clothing, posture and movement, and it is not a substitute for a clinical monitor.
          </li>
          <li>
            <strong>Face signals</strong> such as an unusual stretch or uneven expression are prompts to check on
            someone. They do not detect a stroke or any other condition.
          </li>
          <li>
            <strong>Movement and posture</strong> counts and feedback are guides for exercise someone has already been
            advised to do. Stop if anything hurts, and follow your physiotherapist&apos;s advice over the app&apos;s.
          </li>
          <li>
            <strong>Nutrition</strong> energy and nutrient values are estimates from public food tables and your answers.
            Photos are matched by a general image model, which can be wrong. They are not dietary advice for a medical
            condition.
          </li>
          <li>
            <strong>Health outlook</strong> combines your logs with local weather to suggest everyday precautions. It is
            not a risk score from a clinician.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="Urgent symptoms">
        <p>
          If Asha recognises words that may mean an emergency, such as chest pain or trouble breathing, it tells you to
          get help now before anything else. It can miss these words. Never wait for Asha to tell you to seek help.
        </p>
      </LegalSection>

      <LegalSection title="Talk to Asha">
        <p>
          Answers from Talk to Asha are general information written by AI. They can be wrong. Do not start, stop or change
          a medicine or treatment because of them; ask the person who prescribed it.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
