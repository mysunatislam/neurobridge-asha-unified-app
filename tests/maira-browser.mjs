// Asha's AI from the person's side: the app's own server, provider code and pages, with a stand-in at
// MAIRA's address (tests/fixtures/fake-maira.mjs). MAIRA answering, a dropped call, a rejected key, an
// outage, no internet, and coming back. In each one the person gets an answer and can see who gave it.
//   npm run build && node tests/maira-browser.mjs   (starts its own server on port 4183; no key needed)
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
assert.ok(fs.existsSync(path.join(root, ".next/BUILD_ID")), "run npm run build first");
const port = 4183, base = `http://127.0.0.1:${port}`;
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "asha-maira-"));
const file = path.join(folder, "state.json");
const maira = (mode) => fs.writeFileSync(file, JSON.stringify({ mode }));
maira("ok");

// Only what this server needs: no key, store or backup of whoever runs the test. The key has a line
// break after it, as a pasted one often does.
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/MAIRA|GEMINI|GATEWAY|SUPABASE|BLOB|VERCEL|VAPID/.test(k)));
const server = spawn(process.execPath, ["--import", new URL("./fixtures/fake-maira.mjs", import.meta.url).href, "node_modules/next/dist/bin/next", "start", "-p", String(port), "-H", "127.0.0.1"], {
  cwd: root,
  env: { ...clean, MAIRA_API_KEY: "test-key\n", MAIRA_PROJECT_KEY: "test-project", ASHA_GATEWAY: "off", ASHA_FAKE_MAIRA: file },
  stdio: ["ignore", "pipe", "pipe"],
});
let log = "";
for (const s of [server.stdout, server.stderr]) s.on("data", (d) => (log += d));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true, args: ["--no-sandbox", "--no-proxy-server"] });
const errors = [];
try {
  for (let i = 0; ; i++) {
    if (await fetch(base + "/api/health").then((r) => r.ok, () => false)) break;
    assert.ok(i < 60, `the server started\n${log}`);
    await new Promise((r) => setTimeout(r, 500));
  }
  assert.equal((await (await fetch(base + "/api/health?check=ai")).json()).ai.status, "online");

  const open = async (url) => {
    const context = await browser.newContext({ viewport: { width: 1200, height: 860 }, serviceWorkers: "block" });
    await context.addInitScript(() => localStorage.setItem("asha_live_settings", JSON.stringify({ cloud: true, language: "en" })));
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base + url);
    return { context, page };
  };

  // ---------- Talk to Asha ----------
  {
    const { context, page } = await open("/dashboard/patient/assistant");
    const state = (s) => page.locator(`[data-testid=ai-status][data-state=${s}]`).waitFor();
    const ask = async (text) => {
      await page.waitForTimeout(1600); // the server's pause between a guest's questions
      const before = await page.locator("[aria-live=polite] p[lang], [aria-live=polite] .bg-wash > p").count();
      await page.getByLabel("Message Asha").fill(text);
      const [response] = await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/asha"), { timeout: 20000 }).catch(() => null), page.getByRole("button", { name: "Send" }).click()]);
      await page.waitForFunction((n) => document.querySelectorAll("[aria-live=polite] p[lang], [aria-live=polite] .bg-wash > p").length > n + 1, before);
      await page.getByText("Asha is thinking…").waitFor({ state: "detached" });
      return { text: await page.locator("[aria-live=polite]").innerText(), body: response ? await response.json().catch(() => null) : null };
    };
    await state("online");
    const answered = await ask("How does EyeSpeak work?");
    assert.match(answered.text, /Maira here\./);
    assert.deepEqual(answered.body.orchestration.steps.find((s) => s.tool === "maira_generate"), { tool: "maira_generate", status: "completed" });
    console.log(`  MAIRA answered in the app: "${answered.body.reply}" (${answered.body.orchestration.model})`);

    maira("hiccup");
    const hiccup = await ask("Tell me about FaceSpeak please");
    assert.equal(hiccup.body.answeredBy, undefined, "a 502 is tried again, and MAIRA still answers");
    await state("online");

    maira("down");
    const down = await ask("How does VitalSense work?");
    assert.equal(down.body.answeredBy, "guide");
    assert.match(down.body.reply, /VitalSense/);
    await state("guide");
    assert.match(await page.getByTestId("reply-notice").last().textContent(), /Asha's guide/);
    await page.screenshot({ path: path.join(root, "artifacts/assistant-ai-down.png") });

    maira("rejected");
    const rejected = await ask("I need water");
    assert.equal(rejected.body.proposal.kind, "water", "a need still leads to a confirmation");
    await page.getByRole("button", { name: /Ask caregiver/ }).last().waitFor();

    maira("ok");
    assert.match((await ask("How does Move work?")).text.split("How does Move work?").pop(), /Maira here\./);
    await state("online");

    await context.setOffline(true);
    await state("offline");
    const offline = await ask("What can you do?");
    assert.equal(offline.body, null);
    assert.match(offline.text.split("What can you do?").pop(), /FaceSpeak|EyeSpeak/);
    await context.setOffline(false);
    await state("online");
    console.log("  dropped call, outage, rejected key and no internet: answered each time, status shown, and back to MAIRA by itself");
    await context.close();
  }

  // ---------- SenseAssist (React) ----------
  {
    const { context, page } = await open("/dashboard/patient/senseassist");
    await page.locator("[data-testid=ai-status][data-state=online]").waitFor();
    await context.close();
  }

  // ---------- The older assistive page ----------
  {
    const { context, page } = await open("/assistive.html");
    await page.waitForFunction(() => typeof document.getElementById("chatForm")?.onsubmit === "function");
    const ask = (text) => page.evaluate((text) => {
      document.getElementById("chatInput").value = text;
      const form = document.getElementById("chatForm");
      form.requestSubmit(form.querySelector("button:not([type=button])"));
    }, text);
    const badge = (text) => page.waitForFunction((t) => document.getElementById("cloudBadge")?.textContent === t, text);
    await page.waitForTimeout(1600);
    await ask("Could you explain how looking at words helps me?");
    await badge("Asha connected");
    assert.match(await page.locator("#chatPanel").evaluate((el) => el.textContent), /Maira here\./, "asked as a guest, without a care circle");
    await context.setOffline(true);
    await ask("Could you explain how resting helps me?");
    await badge("AI unavailable: Asha's guide");
    assert.match(await page.locator("#chatPanel").evaluate((el) => el.textContent), /I can't reach my AI right now\. The word, face, eye and hand controls on this page still work\./);
    console.log("  the older page: MAIRA answers without a care circle, and without internet it says what still works");
    await context.close();
  }
  assert.doesNotMatch(log, /test-key|test-project/, "no key in the server's log");
} finally {
  await browser.close();
  server.kill();
  fs.rmSync(folder, { recursive: true, force: true });
}
assert.deepEqual(errors, [], "no page errors");
console.log("Maira browser: the assistant, SenseAssist and the older page with MAIRA working, failing and coming back passed");
