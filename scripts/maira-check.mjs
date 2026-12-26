// Finds out why Asha's AI is or isn't answering, one step at a time, with your own key:
//   npm run maira:check            the key, the profiles, and one short test question per task
//   npm run maira:check -- --no-questions   the key and the profiles only (uses no AI allowance)
// The keys are read from the environment or from .env.local, which is git-ignored. Put them there
// yourself (MAIRA_API_KEY=… and MAIRA_PROJECT_KEY=…). They are never printed, and neither are profile IDs.
import fs from "node:fs";
import { createMairaProvider, MAIRA_ROUTES } from "../src/server/lib/maira-provider.js";

if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");

const HELP = {
  not_configured: "MAIRA_API_KEY or MAIRA_PROJECT_KEY is missing. Add both to .env.local (this computer) or to the server's environment variables (the live site).",
  credentials_rejected: "MAIRA refused the key. It has expired, was replaced, or belongs to another project. Make a new key in your Gigalogy account and update it everywhere it is used. On Vercel, changing a key also needs a new deployment.",
  model_unavailable: "The key works, but the account has no AI profile with the name this task needs. Create it in Gigalogy, or set the task's MAIRA_…_PROFILE_ID to one you have.",
  provider_busy: "MAIRA says there are too many requests, or the plan's allowance is used up. Check the usage page of your Gigalogy account.",
  provider_unavailable: "MAIRA answered with a server error. This is on their side: try again later.",
  connection_failed: "MAIRA could not be reached from this computer. Check the internet connection, a VPN or a firewall.",
  timeout: "MAIRA took too long to answer. Try again; if it keeps happening, the profile's model may be overloaded.",
  profiles_unavailable: "MAIRA answered, but not with a list of profiles. Its API may have changed.",
  invalid_response: "MAIRA answered, but with no text. Open the profile in Gigalogy and test it there.",
};
const fail = (step, code) => {
  console.log(`✗ ${step}: ${code}\n  ${HELP[code] ?? "Unexpected fault."}`);
  process.exitCode = 1;
};

const maira = createMairaProvider();
const { ok, code, tasks } = await maira.check();
if (!ok && !Object.keys(tasks).length) fail("Key", code);
else {
  console.log("✓ Key accepted by MAIRA");
  for (const [task, match] of Object.entries(tasks)) {
    const { name, model } = MAIRA_ROUTES[task];
    if (match === "missing") {
      fail(`Profile for ${task} ("${name}")`, "model_unavailable");
      continue;
    }
    console.log(`✓ Profile for ${task} ("${name}")${match === "model_changed" ? `: found, on another model than ${model}; Asha uses it anyway` : ""}`);
    if (process.argv.includes("--no-questions")) continue;
    try {
      const { model: answered, elapsedMs } = await maira.ask({ task, query: "Connection test. Reply with the single word: ready", patientId: "connection-check", language: "en" });
      console.log(`✓ ${task} answered in ${(elapsedMs / 1000).toFixed(1)} s (${answered})`);
    } catch (error) {
      fail(`Question to ${task}`, error.code ?? "unknown");
    }
  }
}
if (!process.exitCode) console.log("Everything Asha needs from MAIRA is working on this computer.");
