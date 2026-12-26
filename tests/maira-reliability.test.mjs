// Asha's AI when things go wrong: what is tried again, what is not, who answered, and that somebody
// always does. MAIRA and the backup are stand-ins here; no key and no network are used.
import assert from "node:assert/strict";
import { test } from "node:test";
import { offlineReply, mustBeTold } from "../public/engine/offline-reply.js";
import { aiStatus } from "../src/server/handlers/health.js";
import { createAshaOrchestrator } from "../src/server/lib/asha-orchestrator.js";
import { createCareService } from "../src/server/lib/care-service.js";
import { createLlmProvider } from "../src/server/lib/llm-provider.js";
import { createMairaProvider, MairaProviderError } from "../src/server/lib/maira-provider.js";

const env = { MAIRA_API_KEY: "private-api-key", MAIRA_PROJECT_KEY: "private-project-key" };
const backupEnv = { ...env, GEMINI_API_KEY: "private-gemini-key" };
const PROFILES = [
  { id: "private-chat-id", name: "ashagemini", model: "gemini-flash-latest" },
  { id: "private-speech-id", name: "Asgagpt", model: "gpt-5.6-sol" },
  { id: "private-bilingual-id", name: "Asgaclaude", model: "claude-opus-4-8" },
];
const list = (profiles = PROFILES) => Response.json({ detail: { response: { profiles } } });
const say = (text = "Ready") => Response.json({ detail: { response: text } });
const status = (code) => new Response(null, { status: code });
const input = { query: "A nonidentifying test message.", patientId: "demo-test" };
const code = (expected) => (error) => error instanceof MairaProviderError && error.code === expected;

/** MAIRA (and the backup) as lists of what happens to each call in turn; the last one repeats. */
function service({ lists = [() => list()], asks = [() => say()], backup = [() => status(500)] } = {}) {
  const seen = { lists: 0, asks: 0, backup: 0, headers: [], profileIds: [] };
  const next = (steps, count) => steps[Math.min(count, steps.length) - 1]();
  const fetchImpl = async (url, options) => {
    if (!String(url).includes("gigalogy")) return next(backup, ++seen.backup);
    seen.headers.push(options.headers);
    if (options.method === "GET") return next(lists, ++seen.lists);
    seen.profileIds.push(JSON.parse(options.body).gpt_profile_id);
    return next(asks, ++seen.asks);
  };
  return { seen, fetchImpl };
}
const maira = (steps, extra = {}) => {
  const s = service(steps);
  return { ...s, provider: createMairaProvider({ env, fetchImpl: s.fetchImpl, pause: async () => {}, ...extra }) };
};
const dropped = () => {
  throw new TypeError("fetch failed");
};
const backupSays = (text = "From the backup") => Response.json({ choices: [{ message: { content: text } }] });

test("keys pasted with a line break, spaces or quotes still work", async () => {
  for (const wrap of [(k) => k + "\n", (k) => ` ${k}\r\n`, (k) => `"${k}"`, (k) => `'${k}'\n`]) {
    const { seen, provider } = maira({}, { env: { MAIRA_API_KEY: wrap("the-key"), MAIRA_PROJECT_KEY: wrap("the-project") } });
    assert.equal((await provider.ask(input)).text, "Ready");
    assert.ok(seen.headers.every((h) => h["api-key"] === "the-key" && h["project-key"] === "the-project"));
  }
  const blank = maira({}, { env: { MAIRA_API_KEY: "\n", MAIRA_PROJECT_KEY: " " } });
  assert.equal(blank.provider.configured(), false);
  await assert.rejects(blank.provider.ask(input), code("not_configured"));
});

test("a dropped connection or a server error is tried once more, and only once", async () => {
  for (const fault of [dropped, () => status(502)]) {
    const passing = maira({ asks: [fault, () => say()] });
    assert.equal((await passing.provider.ask(input)).text, "Ready");
    assert.equal(passing.seen.asks, 2);
    const lasting = maira({ asks: [fault] });
    await assert.rejects(lasting.provider.ask(input), (e) => ["connection_failed", "provider_unavailable"].includes(e.code));
    assert.equal(lasting.seen.asks, 2);
  }
});

test("a rejected key, a busy service and an unusable reply are not tried again", async () => {
  for (const [fault, expected] of [[() => status(401), "credentials_rejected"], [() => status(429), "provider_busy"], [() => say(" "), "invalid_response"]]) {
    const { seen, provider } = maira({ asks: [fault] });
    await assert.rejects(provider.ask(input), code(expected));
    assert.equal(seen.asks, 1, expected);
    assert.deepEqual([provider.last().ok, provider.last().code], [false, expected]);
  }
});

test("loading the profiles and the second try stay inside the one time limit", async () => {
  let clock = 0;
  const { seen, provider } = maira({ asks: [() => ((clock += 8000), status(503))] }, { now: () => clock });
  await assert.rejects(provider.ask({ ...input, timeoutMs: 10000 }), code("provider_unavailable"));
  assert.equal(seen.asks, 1, "2 s are not enough for another try");
  const slow = maira({ asks: [() => new Promise(() => {})] });
  const started = Date.now();
  await assert.rejects(slow.provider.ask({ ...input, timeoutMs: 1000 }), code("timeout"));
  assert.ok(Date.now() - started < 2500);
  assert.equal(slow.seen.asks, 1, "a timeout is not tried again");
});

test("a profile moved to a newer model is still used, and the reply names the real model", async () => {
  const moved = PROFILES.map((p) => (p.name === "ashagemini" ? { ...p, name: "AshaGemini ", model: "gemini-9-flash" } : p));
  const { seen, provider } = maira({ lists: [() => list(moved)] });
  assert.equal((await provider.ask(input)).model, "gemini-9-flash");
  assert.deepEqual(seen.profileIds, ["private-chat-id"]);
  assert.deepEqual((await provider.check()).tasks, { conversation: "model_changed", speech: "ready", bilingual: "ready" });
  // The expected model wins when both are there, and nobody else's profile is borrowed.
  const both = maira({ lists: [() => list([{ id: "newer", name: "ashagemini", model: "gemini-9-flash" }, ...PROFILES])] });
  await both.provider.ask(input);
  assert.deepEqual(both.seen.profileIds, ["private-chat-id"]);
  const other = maira({ lists: [() => list([{ id: "x", name: "someone-else", model: "gemini-flash-latest" }])] });
  await assert.rejects(other.provider.ask(input), code("model_unavailable"));
});

test("a profile list that loaded before outlives a failed reload, but not a rejected key", async () => {
  let clock = 0;
  const later = maira({ lists: [() => list(), () => status(503)] }, { now: () => clock });
  await later.provider.ask(input);
  clock += 60 * 60 * 1000;
  assert.equal((await later.provider.ask(input)).text, "Ready");
  clock += 24 * 60 * 60 * 1000;
  await assert.rejects(later.provider.ask(input), code("provider_unavailable"));
  clock = 0;
  const revoked = maira({ lists: [() => list(), () => status(401)] }, { now: () => clock });
  await revoked.provider.ask(input);
  clock += 60 * 60 * 1000;
  await assert.rejects(revoked.provider.ask(input), code("credentials_rejected"));
});

test("the check asks MAIRA itself, at most once a minute, and gives away nothing private", async () => {
  let clock = 0;
  const { seen, provider } = maira({ lists: [() => list(), () => status(401)] }, { now: () => clock });
  assert.deepEqual(await provider.check(), { ok: true, code: null, tasks: { conversation: "ready", speech: "ready", bilingual: "ready" } });
  await Promise.all([provider.check(), provider.check()]);
  assert.equal(seen.lists, 1);
  clock += 61000;
  const rejected = await provider.check();
  assert.deepEqual(rejected, { ok: false, code: "credentials_rejected", tasks: {} }, "a list in memory does not hide a dead key");
  assert.equal(seen.asks, 0, "no question is sent");
  assert.doesNotMatch(JSON.stringify([rejected, provider.last()]), /private/);
});

test("/api/health?check=ai says online, backup or offline", async () => {
  const at = (steps, e) => aiStatus(createLlmProvider({ env: e, fetchImpl: service(steps).fetchImpl }));
  assert.equal((await at({}, env)).status, "online");
  const dead = await at({ lists: [() => status(403)] }, env);
  assert.deepEqual([dead.status, dead.maira.code, dead.backupConfigured], ["offline", "credentials_rejected", false]);
  assert.equal((await at({ lists: [() => status(403)] }, backupEnv)).status, "backup");
  assert.equal((await at({}, {})).maira.code, "not_configured");
});

test("the backup's answers are never credited to MAIRA, and say why it did not answer", async () => {
  const s = service({ lists: [() => status(401)], backup: [() => backupSays('{"reply":"Hello, I am Asha.","source_ids":[],"tool_calls":[]}')] });
  const provider = createLlmProvider({ env: backupEnv, fetchImpl: s.fetchImpl });
  const run = () => createAshaOrchestrator({ provider, retrieve: () => [] }).run({ patientId: "p", profile: {}, text: "Hello" });
  for (const again of [false, true]) {
    const { reply, orchestration } = await run();
    assert.equal(reply, "Hello, I am Asha.");
    assert.equal(orchestration.provider, "backup");
    assert.deepEqual(orchestration.steps.filter((x) => /generate/.test(x.tool)), [
      { tool: "maira_generate", status: "failed", code: "credentials_rejected" },
      { tool: "backup_generate", status: "completed" },
    ], again ? "also while MAIRA is being skipped" : "");
  }
  assert.equal(s.seen.lists, 1, "a rejected key is not tried on every message");

  const working = createLlmProvider({ env: backupEnv, fetchImpl: service({ asks: [() => say('{"reply":"Hello from Maira.","source_ids":[],"tool_calls":[]}')] }).fetchImpl });
  const { orchestration } = await createAshaOrchestrator({ provider: working, retrieve: () => [] }).run({ patientId: "p", profile: {}, text: "Hello" });
  assert.equal(orchestration.provider, undefined);
  assert.ok(orchestration.steps.some((x) => x.tool === "maira_generate" && x.status === "completed"));
});

test("when the backup fails while MAIRA is being rested, MAIRA is asked after all", async () => {
  const s = service({ asks: [() => status(503), () => status(503), () => say("Back again")], backup: [() => backupSays(), () => status(429)] });
  const provider = createLlmProvider({ env: backupEnv, fetchImpl: s.fetchImpl });
  const first = await provider.ask(input);
  assert.deepEqual([first.text, first.mairaCode], ["From the backup", "provider_unavailable"]);
  const second = await provider.ask(input);
  assert.deepEqual([second.text, second.mairaCode], ["Back again", undefined]);
});

test("Care tries the other AI profile, and then still answers", async () => {
  const quiet = console.warn;
  console.warn = () => {};
  try {
    const tasks = [];
    const other = createCareService({ ask: async ({ task }) => {
      tasks.push(task);
      if (tasks.length === 1) throw new MairaProviderError("model_unavailable", "gone", 503);
      return { text: '{"reply":"Write down when it started. What would you like to ask at the visit?"}', model: "m" };
    } });
    const question = { text: "How do I prepare for my visit?", consent: true, patientId: "p" };
    assert.equal((await other.explain(question)).generated, true);
    assert.deepEqual(tasks, ["conversation", "bilingual"]);
    const down = await createCareService({ ask: async () => { throw new MairaProviderError("credentials_rejected", "no", 503); } }).explain(question);
    assert.equal(down.cloudStatus, "unavailable");
    assert.ok(down.reply.length > 20);
  } finally {
    console.warn = quiet;
  }
});

test("without a connection the page still answers, keeps the words as heard, and claims nothing was sent", () => {
  for (const [text, language, lang] of [["I need water", "en", "en"], ["আমার পানি লাগবে", "auto", "bn"]]) {
    const chat = offlineReply(text, { language });
    assert.deepEqual([chat.answeredBy, chat.language], ["guide", lang]);
    assert.ok(chat.reply.length > 40);
    assert.doesNotMatch(chat.reply, /\b(sent|told|called)\b/i);
    const words = offlineReply(text, { mode: "interpret", language });
    assert.equal(words.candidate, text);
    assert.deepEqual(words.alternatives, []);
    assert.ok(words.question);
  }
  assert.deepEqual([401, 403, 429, 500, 503, undefined].map(mustBeTold), [true, true, true, false, false, false]);
});
