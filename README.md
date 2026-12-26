# NeuroBridge Asha · Unified app

> **This is a demonstration application, not a validated clinical device.** Camera-derived
> posture, facial asymmetry and pulse are engineering observations, not diagnoses. The app
> does not place telephone calls, and a caregiver is contacted only when a real push
> delivery confirms it. See [`docs/CLINICAL_SAFETY_BOUNDARIES.md`](docs/CLINICAL_SAFETY_BOUNDARIES.md).

## Stack (Next.js + Tailwind)

```bash
npm install
npm run dev        # http://localhost:3000  (landing at /, workspace at /dashboard)
npm run build && npm start
npm test           # unit tests
```

```
src/
  app/                    Next.js App Router
    page.tsx              Landing page (sections composed from components/landing)
    dashboard/            Patient and caregiver workspace (old /app links redirect here)
    api/*/route.ts        API routes (session, care, asha, nutrition, clinic, cleanup, health)
  components/
    ui/                   Reusable primitives: Button, Container, Section, SectionHeading,
                          Eyebrow, FeatureItem, VideoFrame, Reveal, icons
    landing/              Landing sections (Navbar, Hero, Story, Modules, Plans, ...)
    dashboard/ patient/ caregiver/ auth/   Dashboard UI building blocks
  content/landing.ts      All landing copy and data — edit text here
  features/enquiry/       Contact/enquiry form (email + WhatsApp drafts)
  server/
    handlers/             API logic (framework-independent, unit-tested)
    lib/                  Storage, Maira provider, orchestration, retrieval
    node-adapter.ts       Runs handlers inside Next route handlers
public/
  engine/                 Browser engine: camera, ML workers, calibration, caregiver sync
  assistive.html          The retained assistive app (FaceSpeak, FingerSpeak, VitalSense,
                          SenseAssist, Posture, Care Circle)
  everyday.html           The retained Everyday companion (Nutrition, Move, EyeSpeak, Care, Clinic)
  neuroface/, models/     MediaPipe/TF vendor files and model weights
```

**Adding videos:** set `src` on `hero.video` / `modulesIntro.video` in `src/content/landing.ts`
(e.g. put `asha-demo.mp4` in `public/videos/` and use `"/videos/asha-demo.mp4"`). Until then a
branded placeholder is shown.

### The four surfaces

| Surface | URL | What it is |
|---|---|---|
| Landing | `/` | The marketing page |
| Workspace | `/dashboard/**` | The React patient and caregiver workspace |
| Assistive app | `/assistive.html` | The retained assistive app |
| Everyday companion | `/everyday.html` | The retained Everyday companion |

### Dashboard

| Role | Route | Pages |
|---|---|---|
| Patient | `/dashboard/patient` | Home, Communicate, Talk to Asha, Care journal, EyeSpeak (+ spell a message), FaceSpeak, FingerSpeak, Nutrition, Posture, SenseAssist, VitalSense, Practise your signals, Wellbeing, Settings |
| Patient (Move) | `/dashboard/patient/move` | Explore, Build a plan, My plan, Live workout, Progress, Safety, Clinician programs |
| Caregiver | `/dashboard/caregiver` | Overview, Requests, Patients, Add patient, Patient profile, Settings |

- `src/features/perception` — one shared camera + engine (`PerceptionProvider`, `CameraView`, hooks)
- `src/features/requests` — propose → confirm → send flow, signal triggers (blink, gestures, cues), heartbeat
- `src/features/session` — device credentials, care circles, private links
- `src/features/caregiver` — live care-circle polling, receipts, acknowledgements, push
- `src/components/dashboard` — shell, sidebar, panels, stats, pills, dialog, switch, sparkline

Local dev without cloud storage: `ASHA_MEMORY_STORE=1 LOCAL_DEV=1 npm run dev` (in-memory, dev only).
LAN demo without cloud storage: `ASHA_MEMORY_STORE=1 ASHA_MEMORY_STORE_PRODUCTION=1 LOCAL_DEV=1 npm run serve:lan` — see `docs/LAN_SETUP.md`.
**Phones must open the https address** (`https://<lan-ip>:8443`), not the http one. A browser only exposes the camera in a secure context, so `http://<lan-ip>:3000` cannot open a camera at all.

Routes: `/` landing · `/dashboard` workspace · `/assistive.html` assistive app ·
`/everyday.html` Everyday companion. The old `/app`, `/care`, `/patient` and
`/?module=…` / `/?role=…` links redirect to `/assistive.html`; a private credential is
carried in the URL **fragment** (`#patientId=…&token=…`), never in the query string.

The 2026-11 repository audit: [`docs/FULL_AUDIT_REPORT.md`](docs/FULL_AUDIT_REPORT.md)
(what was found and fixed) · [`docs/TEST_RESULTS.md`](docs/TEST_RESULTS.md) (what was
run, and what could not be run here) · [`docs/REMAINING_ISSUES.md`](docs/REMAINING_ISSUES.md)
· [`docs/VISUAL_AUDIT_REPORT.md`](docs/VISUAL_AUDIT_REPORT.md) (the visual and responsive
audit) · [`docs/ROADMAP.md`](docs/ROADMAP.md) (what is left, and what each item needs)
(what is still open).


A new application built from the preserved `neurobridge-asha-unified-web` assets. Original repositories are not modified.

## Live application

- Patient / caregiver setup: https://neurobridge-asha-live.vercel.app/
- Direct FaceSpeak demo: https://neurobridge-asha-live.vercel.app/?module=facespeak
- Caregiver dashboard: https://neurobridge-asha-live.vercel.app/?role=caregiver
- New source repository: https://github.com/mysunatislam/neurobridge-asha-unified-app

## Explore without a patient link

Choose **Explore live demo** on the first page or open a direct `?module=` link. FaceSpeak, FingerSpeak, VitalSense, SenseAssist and posture are all available in Details. Tap **Start camera** to run the actual models; guided calibration can be tried there. A generic demo care circle is created automatically when the service is available, so Asha chat and confirmed caregiver requests can also be tested without pasting credentials. Cloud chat asks for consent before sending words. To test delivery on another phone, use **Copy demo caregiver link**. If the service is down, local sensing still opens and the page identifies the missing cloud connection.

## Two-phone walkthrough

1. Open the main link and choose **Set up with a caregiver**. On **Tell Asha about you**, optionally choose support needs or skip. Next select actual capabilities, including vision, hearing and speech. Speech support is suggested alongside other viable modes, not instead of them.
2. Select **Next**, review the recommendation, and create a private care circle.
3. If the setup was completed on the patient phone, stay there; no patient link is needed. Copy the **caregiver link** to the other phone. If setup was completed elsewhere, use the patient link on the patient phone. An ID alone cannot authorize access.
4. On the patient phone choose **Start support**. Open **Details → FaceSpeak · NeuroFace Sense** for the full facial dashboard. Relax with eyes open briefly to learn the observation reference, then choose **Calibrate patient** for measured gesture calibration; unsupported movements can be skipped. FingerSpeak opens its complete two-hand calibration, speaking and evaluation studio on the same camera.
5. Tap Water, confirm, then acknowledge on the caregiver phone. The patient sees Sent → Received → Acknowledged. The same request flow is used for trained gestures and confirmed speech.
6. The caregiver can enable push notifications. On iOS, install the page to the Home Screen first. Foreground dashboard polling works without push. Allow sound on the patient device with an initial touch.

## Implemented

- Clean light-theme responsive UI and installable PWA. Large controls, visible labels, keyboard focus, reduced-motion support, live status, movable floating Asha companion.
- Capability assessment and recommendations without module access restrictions. Manual interface choice is always possible.
- Optional “Tell Asha about you” setup: accident-related voice loss, ALS, stroke recovery, cerebral palsy, older-adult support, locked-in syndrome, autism, temporary voice loss or another reason. Multiple choices, goals, and skip are supported. This self-described context is editable by the caregiver and is never used to infer or limit capabilities.
- NeuroFace Sense (including FaceSpeak calibration), FingerSpeak, VitalSense and posture remain enabled together on the shared camera, regardless of the open details tab. Live status distinguishes tracked signals from searching or weak signals. Facial expression values are model signals, never a percentage of the patient's ability.
- One camera stream shared by face, two independent hands, local forehead/cheek color-pulse sampling, and body pose. Face/pose and hand processing use independently backpressured workers where supported, with GPU/CPU and compatible single-worker/foreground fallbacks. FingerSpeak receives priority hand sampling during calibration or live use without opening another camera. VitalSense samples new video frames independently of model inference speed.
- FaceSpeak: measured neutral baseline; practiced rapid triple blink and separate longer confirmation blink for eye-only communication; three observed repetitions for selected smile/pucker/nod/head-turn skills; only captured skills enabled. Asha asks before a caregiver request is sent. Normal blink counts never send requests.
- NeuroFace details restore the original neutral-relative AU geometry for eyebrow raise/lowering, cheek raise, smile, lip stretch and lip opening; bilateral eye/smile measurements; yaw/pitch/roll and nod state; motion curves; and an exportable observation log. The original blink/smile/head state machines and calibrated thresholds are preserved. Signal consistency is not a motor-ability score.
- The visible blink count follows completed bilateral dips and recoveries in the same raw EAR signal as the curve, using a recent open-eye reference rather than a stale maximum or saved camera baseline. Tracking gaps, isolated spikes, winks and held closures are rejected. These observed blinks never emit FaceSpeak commands; deliberate calibrated request recognition stays separate.
- FingerSpeak: the original full two-hand interface, real recorded samples, guided calibration, temporal model training, prototype/DTW comparison, held-out evaluation, probability curves, and live intent/release gating. Its model and samples are scoped to the patient and retained when moving between pages. Familiar-pose three-hold mappings remain an optional shortcut. Assessment never blocks this module.
- Body posture: MediaPipe Pose Landmarker Lite in every patient view. Optional YOLO26n-pose ONNX cross-check in its own worker. Actual body landmarks, not a decorative overlay.
- Rest-like to awake-like check-in: continuous valid closed-eye/still-body observations for 60 seconds, then open eyes and movement. Occlusion or tracking gaps reset evidence. This does **not** measure sleep stages.
- Sustained posture or asymmetric lip cues prompt the patient to confirm a caregiver request. The original lateral-lip (3.5% face width) and corner-asymmetry (4%) thresholds use a same-side 60-second observation timer, with pose/symmetric-smile guards and tracking-loss reset. Startup displacement is not learned away as neutral. A flag is not a seizure diagnosis and never places an automatic emergency call.
- VitalSense: restores the three-region POS/FFT pipeline from `neurobridge-asha-unified-web/vitalsense`, rather than the separate PulseSight prototype. The full view includes pulse and breathing estimates, signal quality, 30-second resting-reference calibration, waveform, session trend, provisional optical HRV and CSV reading log. Continuous 12-second pulse and 30-second breathing windows must be actually observed; gaps, frozen frames, poor light and excess motion clear current readings. No fabricated blood pressure, SpO2 or temperature values.
- SenseAssist: a user-started listening window of up to 90 seconds that reconnects after browser silence cutoffs, pauses while Asha speaks, and stops when the page is hidden or the module changes; browser transcription/dictation, editable heard text, server-powered AI interpretation with alternatives and explicit speaker confirmation, spoken output, caregiver sending, and AI practice guidance. Other nearby voices can still be picked up by the microphone; this is not speaker identification or guaranteed echo cancellation.
- Asha server-side intelligence from every module. Device voice selection and recorded caregiver phrases; confirmed local preferences and optional needs scanning. No voice-cloning claim.
- Patient-scoped caregiver requests, separate hashed role tokens, idempotent retries, received/acknowledged receipts, current status, multiple assigned patients, and optional web push. Notification bodies contain no patient details.
- API keys are server environment variables only. Private storage namespace, rate limits, origin checks, consent, no-store responses, and daily expired-session cleanup.

## License

Asha's own source code is released under the [MIT License](LICENSE). Bundled third-party models and libraries keep their own licenses (for example, the optional YOLO26n-pose model is AGPL-3.0). See `public/models/README.md`.

## AI tools and APIs used (disclosure)

**AI inside the product**

- **Language models, server-side only:** Asha's assistant calls the Maira text API, routing English conversation to a Gemini Flash profile, unclear speech to a GPT profile, and Bangla or mixed Bangla-English to a Claude Opus profile (see "Asha model routing and retrieval" below). Keys stay in server environment variables. Cloud chat asks for consent before sending words.
- **On-device vision models in the browser:** Google MediaPipe face, hand and Pose Landmarker Lite models; Ultralytics YOLO26n-pose (ONNX, via ONNX Runtime Web) as an optional pose cross-check; MediaPipe EfficientNet-Lite0 image classifier for experimental fruit suggestions in Nutrition. No raw camera images are sent to the cloud.
- **Browser speech APIs:** Web Speech recognition and speech synthesis for SenseAssist and spoken output.

**AI used to build the project**

- Anthropic's Claude (including Claude Code) helped write and review code, tests and documentation. Some pitch visuals were made with Canva's AI image generation. The team reviewed and tested every change.

## Asha model routing and retrieval

The web app stays at `https://neurobridge-asha-live.vercel.app/`; `/app` remains a compatibility entry that redirects to `/assistive.html`. Existing `/?module=…` and private `/?role=…` links and installed PWA startup continue to open the app. The separate public website is `https://asha-neurobridge-website.vercel.app/`, deployed to its **own** Vercel project with no API keys, patient sessions or sensing engines. Its source is not in this repository — it was a self-contained `website/` folder here until commit `a03127b` moved the app to Next.js and the site was split out — so nothing in this repository builds, tests or depends on it. It introduces the pitch-deck story, five capabilities, care-circle flow, team and pilot roadmap. Public Try Asha links explicitly open the original app domain; About Asha in the app opens the separate website. Team contacts use the supplied public GitHub profiles, with no fabricated testimonials or validation claims.

The commercial website includes owner-confirmed portraits of Mysunat, Rahim and Jibon, optimized as lazy-loaded WebP images. Hardware and planned USD pricing follow pitch slides 10 and 21: Plus $5/month, Pro $12/month and an optional $100 camera/switch/mount kit, with phone/tablet and subscription excluded. The separately scoped refurbished-tablet/ESP32 hospital pilot configuration is not misrepresented as part of that add-on. Placement is an illustration, not a shipping-product photo or installation specification. The public email/phone were explicitly supplied for publication. The enquiry form requires contact consent, builds an email or WhatsApp draft and stores/sends nothing on this server; availability and booking remain unconfirmed until the team replies. No payment checkout, fabricated booking receipt or patient-data collection is included.

English conversation prefers the dedicated `asha-fast-conversation-v1` profile when present, with the existing configured Gemini profile as compatibility fallback. The app-scoped profile uses a 384-token response budget, no provider-added chat history, language translation or automatic evaluation. It leaves shared profiles unchanged. App-owned task routing, retrieval, source checks and confirmation gates are unchanged. No orchestration latency figure is quoted here: the numbers this repository can reproduce are the local cost of the orchestration around the provider call (about 1.2 ms per chat turn and 0.3 ms per clarification), while the provider's own round trip depends on upstream timings and cannot be measured from this repository. Simple greetings still use immediate local responses.

VitalSense renders an actual heart silhouette, paced to the current accepted estimate, not a detected individual beat. Weak, stale, hidden or paused observations disable the animation. Canvas sizing, theme reads, ROI geometry and unchanged plots are cached. Only observed waveform positions are blended for smoother display; no signal samples or ECG traces are synthesized. Pulse still requires 12 seconds and breathing 30 seconds of usable observations.

Asha routes English conversation to the configured Gemini Flash profile, unclear speech to the configured GPT profile, and Bangla or Bangla-English conversation to the configured Claude Opus profile. Settings offers automatic, English, Bangla and mixed conversation; SenseAssist has a separate microphone listening language. This routing is a product choice, not a claim that any model is clinically best for a language or speech impairment.

The server retrieves short, relevant excerpts from the `okf/` knowledge bundle and that patient's explicitly confirmed speech corrections stored on the device. The bundle has nine Markdown concepts with OKF v0.2-style frontmatter, provenance and draft status. `okf/compile.mjs` checks each concept against the versioned application guide and generates `okf/generated.js`; Vercel imports that static corpus at runtime. The recorded machine verification means source-text parity only, not human or clinical review. These excerpts are sent as reference data in the prompt. The coordinator asks Maira for a structured answer, checks its format and cited source IDs, and verifies proposed actions against the patient's explicit request. These checks do not establish the factual or clinical correctness of generated text.

The only AI-proposed actions are an optional module suggestion and a caregiver-request proposal. A request still needs the separate patient confirmation before any event is sent. Negated, hypothetical and ambiguous needs do not propose requests. Response Details displays the selected model, retrieved excerpts and checks. The orchestration is implemented by this app around Maira's text API; it does not claim undocumented native tool-calling support.

Keys and profile IDs remain server-side. Optional profile overrides are `MAIRA_CHAT_PROFILE_ID`, `MAIRA_SPEECH_PROFILE_ID` and `MAIRA_BILINGUAL_PROFILE_ID`. Legacy `MAIRA_GPT_PROFILE_ID` applies only to chat. A profile that is missing returns an explicit error; one that has been moved to another model is still used, and the reply reports the model that really answered. A dropped connection or 5xx is tried once more, and when MAIRA cannot answer the backup route does (if set up), then Asha's own guide. `/api/health?check=ai` says whether MAIRA accepts the server's key, and `npm run maira:check` shows which step fails. Confirmed speech wording stays scoped to the current patient and is sent only when cloud assistance is enabled.

## Important current limits

This is a functioning demonstration application, **not a validated clinical or emergency monitoring device**. Camera-derived posture, facial asymmetry and pulse are engineering observations. Do not rely on it as the only means of obtaining assistance.

Browser camera monitoring works only while the patient page remains open and active. A locked/backgrounded phone may stop the camera. Web push is best-effort and OS-dependent; it is not an emergency dispatch service.

The supplied provider key successfully supports text reasoning and speech interpretation. Its dedicated `/v1/voice-typing/session` returned **401** in the integration check. Therefore the shipped microphone transcript comes from browser speech recognition (or keyboard dictation), **not a falsely labeled provider audio transcription service**. No clinical dysarthric-speech accuracy or speaker-identification claim is made. Direct provider audio requires the supported audio endpoint/protocol and corresponding entitlement.

Camera-model tests use official MediaPipe fixtures, not patient validation. Mobile performance and real gesture accuracy depend on device, lighting and positioning; calibrate on the actual patient's phone.

**Nutrition food recognition.** The Nutrition module segments a photo on the device with a
YOLOv8n-seg model over FoodSeg103's 104 ingredient classes and offers the results as catalogue
*candidates*. It does **not** name a Bangladeshi dish, and its model score is not a probability:
over 200 labelled photographs the highest-scoring wrong answer was "cabbage" at 0.99, and on a
real plate of kidney beans the model said "chocolate" at 0.662. Every food is confirmed by the
person, and nutrition comes from USDA food records and the person's amounts, never from the
model. The portion estimate from a photograph has **not** been measured. See
`docs/NUTRITION_AI_ACCURACY_REPORT.md` for the numbers and
`docs/NUTRITION_AI_IMPLEMENTATION_REPORT.md` for what is and is not verified.

**The pinned Next.js version has a published security advisory.** `next build` stops to print
it and asks you to retry; the retry completes and the build is sound, but the framework should
be upgraded before this app is deployed anywhere. (It was not upgraded in the pass that produced
this README — the question was put and answered explicitly: *not now*. So it is an open item,
not a closed one.)

```sh
next upgrade --agent=security --internal-nudge-id=9c616fa7-4009-4709-8935-eaaeb4b06376
```

**The visual audit tooling.** `npm run audit:visual:all` renders every screen at every
viewport in the light, dark and Bangla variants and measures the result; the pass/fail gate is
`npm run test:browser:responsive`. The full account is in
[`docs/VISUAL_AUDIT_REPORT.md`](docs/VISUAL_AUDIT_REPORT.md) and the delivery summary is in
[`docs/DELIVERY_REPORT.md`](docs/DELIVERY_REPORT.md).

## Development

### Setup

```sh
npm install
cp .env.example .env.local     # then fill in what you need
```

Every server variable is listed in [`.env.example`](.env.example) with what happens when it
is absent. None of them may be given a `NEXT_PUBLIC_` prefix, and none of them belongs in
client code, HTML or a URL.

| You want to | Set |
|---|---|
| Run the app with no cloud services at all | `ASHA_MEMORY_STORE=1` (plus `ASHA_MEMORY_STORE_PRODUCTION=1` and `LOCAL_DEV=1` for a production build) |
| Store data privately | `SUPABASE_URL` + `SUPABASE_SECRET_KEY`, after running `supabase/schema.sql` once in the SQL editor |
| Use cloud assistance (Talk to Asha, AI interpretation) | `MAIRA_API_KEY` + `MAIRA_PROJECT_KEY` |
| Send caregiver push notifications | the three `VAPID_*` variables |

Without the Maira keys, `/api/asha` answers `503 "Asha cloud connection is not configured."`
Every local communication control keeps working; only the cloud assistance is off, and the
app says so rather than failing silently.

```sh
npm run dev                     # http://localhost:3000
npm run build && npm start      # production build
npm run serve:lan               # production build on HTTP :3000 and HTTPS :8443 for phones
npm test                        # unit tests
```

`npm run serve:lan` serves the production build on `0.0.0.0:3000` (HTTP) and `0.0.0.0:8443`
(HTTPS, an mkcert certificate in `.certs/`). **A phone must use the HTTPS URL**: a browser only
exposes the camera, the microphone and the push service worker in a secure context, which a
plain `http://<lan-ip>` origin is not. The CA certificate is downloadable at `/asha-ca.pem`.
See [`docs/LAN_SETUP.md`](docs/LAN_SETUP.md).

### Tests

```sh
npm test                 # unit tests (node --test tests/*.test.mjs)
npm run test:browser     # the two-phone request journey
npm run test:everyday    # the Everyday companion, browser + offline
npm run test:browser:all # every browser suite, one after another (~20 minutes)
npm run test:browser:responsive  # the responsive and accessibility gate
npm run models:check     # every pinned model matches its recorded size and SHA-256
npm run tokens:check     # the generated palette is current and legible
node scripts/secret-scan.mjs     # no provider, Vercel or Supabase key in a tracked file
```

Each browser suite also has a script of its own - `npm run test:browser:move`,
`npm run test:browser:eyespeak`, `npm run test:browser:orchestration`, and so on
for all of them - so a single journey can be re-run on its own. The browser
suites expect a server on `http://127.0.0.1:4180`; run a production build
(`npm run build && npm start`) rather than the dev server.

The browser suites need a Chromium and a Playwright install. On a machine where the
bundled ones do not run, point the suite at your own:

```sh
PLAYWRIGHT_MODULE=/path/to/playwright CHROME_PATH=/path/to/chrome node tests/<name>-browser.mjs
```

Browser tests ask for the camera and the microphone. A headless Chromium with no
camera answers with an empty stream, and the modules that need a live picture will
report that no camera is available rather than inventing a signal.

The browser suites create real care circles, so the server they talk to needs a
storage backend. With none configured, `POST /api/session` answers `503` and every
suite that opens a care circle fails at setup. For a local run:

```sh
ASHA_MEMORY_STORE=1 ASHA_MEMORY_STORE_PRODUCTION=1 LOCAL_DEV=1 npm start
```

`ASHA_MEMORY_STORE_PRODUCTION=1` is needed because `npm start` runs with
`NODE_ENV=production`, where the in-memory store is refused by default — a
production deployment that silently lost every write would be worse than one that
refused to start. Switch it on deliberately, and only for a local run.

Two suites talk to the **deployed** site rather than a local server:
`npm run test:api:live` (the deployed API) and `npm run test:browser:production`
(the deployed site end to end; it creates a temporary care circle and deletes it
again). Both are deliberately **not** part of `test:browser:all`, so an ordinary
full run never touches the deployment.

Local preview: http://127.0.0.1:4180. Every `/api/*` endpoint runs locally through `src/app/api/*/route.ts` and `src/server/handlers`; there is no development proxy to the deployed backend, and no secret is ever embedded in the client. Test artifacts are ignored by Git and deployment.

`src/app/` is the Next.js App Router frontend and the `/api/*` routes; `src/server/handlers/` holds the request handlers and `src/server/lib/` the persistence, provider and retrieval code. The camera pipeline and the retained legacy static app live in `public/engine/`, `public/app/` and `public/neuroface/`. The original static export remains in Git history and supporting assets are reused. FingerSpeak is embedded from `neuroface/fingerspeak.html`, receiving hand results and the parent's existing media stream through a same-origin bridge; it cannot request another camera or microphone. Other legacy frontend routes are redirected/excluded on Vercel.

Server secrets: `MAIRA_API_KEY`, `MAIRA_PROJECT_KEY`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `CRON_SECRET`. Never set the Supabase secret or other private keys in frontend code or a public repository. `scripts/provision.mjs` is an operator helper for this workstation; it transfers credentials in memory.

### Supabase cutover

1. In the project's Supabase SQL Editor, run [`supabase/schema.sql`](supabase/schema.sql) once. The table has row-level security enabled, no browser roles can access it, and the server secret alone can read or write it.
2. In the Vercel project's Settings → Environment Variables, set `SUPABASE_URL` to the project URL (`https://<project-ref>.supabase.co`) and `SUPABASE_SECRET_KEY` to a new `sb_secret_...` key from Supabase Settings → API Keys. Apply both to Production and redeploy. The secret must never be added to GitHub, a chat message, or a frontend environment variable.
3. Check `/api/health` for `storageProvider: "supabase"`, then create one demo care circle and send a test request from the patient page to a separate caregiver page. A healthy health response only confirms configuration; the request and receipt verify real storage.

When both variables are present, all existing API routes use the private Supabase table; otherwise they retain the original Blob store. Existing links held only in the old Blob store will need a new care circle if that store is unavailable.

## Verification

- Automated original-engine regression, neutral-relative AU/head, 60-second lip hold, calibration, role, signal rejection and YOLO decoder tests.
- Two isolated browser contexts with real cloud storage: create care circle → patient request → caregiver receipt → acknowledgment → patient confirmation.
- Real cloud interpretation of `wed wabbit wghreen` produced `red rabbit green` with a confirmation question and alternatives.
- Actual MediaPipe/YOLO initialization and real-image pose inference; separate face/two-hand fixtures.
- Shared-camera regression detects both hands and accepts a real 900 ms calibration sequence without weakening the original continuity, frame-count, hand-count or distance checks. Capture allows up to three seconds to obtain that valid window; slow/occluded captures are rejected rather than padded with duplicate frames.
- Responsive screenshots, no horizontal overflow, no application JavaScript exceptions in the browser flow.

Model sources, licenses and hashes: `models/README.md`, `models/manifest.json`, and `neuroface/vendor/manifest.json`. YOLO's AGPL license requires attention before proprietary commercial distribution.
