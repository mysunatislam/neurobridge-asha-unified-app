const BASE = "https://api.recommender.gigalogy.com";
const PROFILE_TTL_MS = 15 * 60 * 1000;
const DISCOVERY_TIMEOUT_MS = 5000;
// The provider's own budget has to be shorter than the request adapter's, or
// the adapter gives up first and the upstream call keeps running with nobody
// waiting for it. The adapter waits 30 s for a handler (52 s on /api/asha,
// which tries a second route and then its guide); one provider call gives up
// at 25 s, so the provider's own timeout is what the person hears — a clear
// "the cloud is busy" rather than a bare server timeout.
const PROVIDER_TIMEOUT_MS = 25000;
// One more try after a dropped connection or a 5xx, when there is time for it. A timeout is not
// tried again (the person has already waited), nor is a rejected key or a busy service.
const RETRY_PAUSE_MS = 400;
const RETRY_NEEDS_MS = 3000;
const TRANSIENT = new Set(["connection_failed", "provider_unavailable"]);
// A profile list that loaded before is still used this long when loading it again fails.
const STALE_PROFILES_MS = 24 * 60 * 60 * 1000;
const CHECK_TTL_MS = 60 * 1000;
const ROUTES = Object.freeze({
  conversation: {
    name: "ashagemini",
    fastName: "asha-fast-conversation-v1",
    model: "gemini-flash-latest",
    envKey: "MAIRA_CHAT_PROFILE_ID",
  },
  speech: {
    name: "Asgagpt",
    model: "gpt-5.6-sol",
    envKey: "MAIRA_SPEECH_PROFILE_ID",
  },
  bilingual: {
    name: "Asgaclaude",
    model: "claude-opus-4-8",
    envKey: "MAIRA_BILINGUAL_PROFILE_ID",
  },
});
// Public, non-secret routing facts (model registry and docs). Profile IDs stay private.
export const MAIRA_ROUTES = Object.freeze(
  Object.fromEntries(
    Object.entries(ROUTES).map(([task, route]) => [
      task,
      Object.freeze({ name: route.name, model: route.model }),
    ]),
  ),
);

// Only fixed, public messages cross the API boundary. Never attach upstream
// bodies, request headers, profile IDs, or raw network errors to this error.
export class MairaProviderError extends Error {
  constructor(code, message, status = 502) {
    super(message);
    this.name = "MairaProviderError";
    this.code = code;
    this.status = status;
  }
}

const cancelled = () =>
  new MairaProviderError("cancelled", "The Asha request was cancelled.", 499);
const timeout = () =>
  new MairaProviderError(
    "timeout",
    "Asha is taking longer than expected. Please try again.",
    504,
  );

// Race as well as abort so cancellation is bounded even for a stalled adapter.
async function bounded(operation, timeoutMs, signal) {
  if (signal?.aborted) throw cancelled();
  const controller = new AbortController();
  let timer;
  let stop;
  const deadline = new Promise((_, reject) => {
    stop = () => {
      reject(cancelled());
      controller.abort();
    };
    signal?.addEventListener("abort", stop, { once: true });
    timer = setTimeout(() => {
      reject(timeout());
      controller.abort();
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      Promise.resolve().then(() => operation(controller.signal)),
      deadline,
    ]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}

function checkStatus(response) {
  if (response.ok) return;
  if (response.status === 401 || response.status === 403)
    throw new MairaProviderError(
      "credentials_rejected",
      "Asha's AI connection needs its server credentials checked.",
      503,
    );
  if (response.status === 429)
    throw new MairaProviderError(
      "provider_busy",
      "Asha's AI service is busy. Please try again shortly.",
      429,
    );
  throw new MairaProviderError(
    "provider_unavailable",
    "Asha's selected AI service is temporarily unavailable.",
  );
}

/**
 * A setting as it was meant. Keys are pasted into a dashboard or piped into a command, and arrive
 * with a line break or quotes around them: the first makes every request fail before it is sent, the
 * second makes the service reject a key that is right.
 */
const setting = (value) => String(value ?? "").trim().replace(/^(["'])(.*)\1$/s, "$2").trim();
const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function createMairaProvider({
  env = process.env,
  fetchImpl = fetch,
  now = Date.now,
  pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  let cachedProfiles = null;
  let cacheUntil = 0;
  let loadedAt = 0;
  let lookup = null;
  let checked = null;
  /** The last thing that happened on a real question: null, or { ok, code, at }. Never any text. */
  let last = null;

  const configured = () => Boolean(setting(env.MAIRA_API_KEY) && setting(env.MAIRA_PROJECT_KEY));
  const headers = () => ({
    "content-type": "application/json",
    "api-key": setting(env.MAIRA_API_KEY),
    "project-key": setting(env.MAIRA_PROJECT_KEY),
  });

  /** Runs attempt(msLeft), and once more after a passing fault if the time allows. */
  async function withRetry(attempt, deadline, signal) {
    try {
      return await attempt(Math.max(1, deadline - now()));
    } catch (error) {
      if (!TRANSIENT.has(error?.code) || signal?.aborted || deadline - now() < RETRY_NEEDS_MS) throw error;
      await pause(RETRY_PAUSE_MS);
      if (signal?.aborted) throw cancelled();
      return attempt(Math.max(1, deadline - now()));
    }
  }

  async function requestJson(url, options, timeoutMs, signal) {
    try {
      return await bounded(
        async (requestSignal) => {
          const response = await fetchImpl(url, {
            ...options,
            signal: requestSignal,
          });
          checkStatus(response);
          try {
            return await response.json();
          } catch {
            throw new MairaProviderError(
              "invalid_response",
              "Asha's AI service returned an unreadable reply.",
            );
          }
        },
        timeoutMs,
        signal,
      );
    } catch (error) {
      if (error instanceof MairaProviderError) throw error;
      throw new MairaProviderError(
        "connection_failed",
        "Asha's AI service could not be reached. Please try again.",
      );
    }
  }

  /** The account's AI profiles. `fresh` asks the service again and never answers from memory. */
  function profiles({ fresh = false } = {}) {
    if (!fresh && cachedProfiles && now() < cacheUntil)
      return Promise.resolve(cachedProfiles);
    if (lookup) return fresh ? lookup : lookup.catch(remembered);
    lookup = (async () => {
      try {
        const data = await withRetry(
          (left) =>
            requestJson(
              `${BASE}/v1/gpt/profiles?start=0&size=100`,
              { method: "GET", headers: headers() },
              left,
            ),
          now() + DISCOVERY_TIMEOUT_MS,
        );
        const available = data?.detail?.response?.profiles;
        if (!Array.isArray(available))
          throw new MairaProviderError(
            "profiles_unavailable",
            "Asha could not load its configured AI models. Please try again.",
            503,
          );
        cachedProfiles = available.filter(
          (profile) =>
            profile &&
            typeof profile.id === "string" &&
            profile.id.trim() &&
            typeof profile.name === "string" &&
            typeof profile.model === "string" &&
            profile.model.trim(),
        );
        loadedAt = now();
        cacheUntil = loadedAt + PROFILE_TTL_MS;
        return cachedProfiles;
      } finally {
        lookup = null;
      }
    })();
    return fresh ? lookup : lookup.catch(remembered);
  }
  /** The list could not be loaded again: the one from earlier today still names the right profiles. */
  function remembered(error) {
    if (cachedProfiles && error?.code !== "credentials_rejected" && now() - loadedAt < STALE_PROFILES_MS) return cachedProfiles;
    throw error;
  }

  /**
   * The profile for a task: the one named in the settings, else this app's own profile by name. The
   * expected model is preferred. When the team has since moved that same profile to a newer model, it is
   * still the profile they chose, so it is used, and replies report the model that really answered.
   */
  function choose(available, task) {
    const route = ROUTES[task];
    const override = setting(env[route.envKey]) || (task === "conversation" ? setting(env.MAIRA_GPT_PROFILE_ID) : "");
    if (override) {
      const profile = available.find((item) => item.id === override);
      return { profile, match: profile ? "ready" : "missing" };
    }
    // The dedicated app profile has a short output budget and no duplicate
    // provider-side history, language detection or retrieval. App-owned RAG,
    // task routing and tool verification remain unchanged. Shared profiles
    // are never modified; keep the original as an explicit compatibility path.
    const names = [route.fastName, route.name].filter(Boolean);
    for (const name of names) {
      const profile = available.find((item) => sameName(item.name, name) && item.model === route.model);
      if (profile) return { profile, match: "ready" };
    }
    for (const name of names) {
      const profile = available.find((item) => sameName(item.name, name));
      if (profile) return { profile, match: "model_changed" };
    }
    return { profile: undefined, match: "missing" };
  }

  async function ask(request = {}) {
    try {
      const answer = await askOnce(request);
      last = { ok: true, code: null, at: now() };
      return answer;
    } catch (error) {
      if (!["cancelled", "invalid_request"].includes(error?.code)) last = { ok: false, code: error?.code ?? "unknown", at: now() };
      throw error;
    }
  }

  async function askOnce({
    task = "conversation",
    query,
    patientId,
    language = "auto",
    module = "companion",
    signal,
    timeoutMs = PROVIDER_TIMEOUT_MS,
  } = {}) {
    const started = now();
    if (signal?.aborted) throw cancelled();
    if (
      !Object.hasOwn(ROUTES, task) ||
      typeof query !== "string" ||
      !query.trim() ||
      query.length > 20000 ||
      typeof patientId !== "string" ||
      !patientId.trim() ||
      patientId.length > 128 ||
      !["en", "bn", "mixed", "auto"].includes(language)
    )
      throw new MairaProviderError(
        "invalid_request",
        "Asha needs a valid task, message, and session.",
        400,
      );
    if (!configured())
      throw new MairaProviderError(
        "not_configured",
        "Asha cloud connection is not configured.",
        503,
      );

    // One budget for everything below: loading the profiles, the question and a second try.
    const deadline = started + Math.max(1000, Math.min(PROVIDER_TIMEOUT_MS, Number(timeoutMs) || PROVIDER_TIMEOUT_MS));
    // A caller may stop waiting, but cannot cancel another caller's discovery.
    const available = await bounded(
      () => profiles(),
      Math.max(1, Math.min(DISCOVERY_TIMEOUT_MS + 100, deadline - now())),
      signal,
    );
    const { profile } = choose(available, task);
    if (!profile)
      throw new MairaProviderError(
        "model_unavailable",
        "The AI model configured for this task is unavailable. Please try another module or ask the app administrator to check its configuration.",
        503,
      );

    const question = {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        user_id: "asha-live-" + patientId,
        query,
        conversation_type: "chat",
        gpt_profile_id: profile.id,
        top_k: 1,
        is_keyword_enabled: false,
        // Omit for mixed/auto: these are app options, not language codes.
        ...(["en", "bn"].includes(language) ? { language } : {}),
        conversation_metadata: {
          source: "asha-live",
          module: String(module).slice(0, 40),
          task,
          language,
        },
      }),
    };
    const data = await withRetry((left) => requestJson(`${BASE}/v1/maira/ask`, question, left, signal), deadline, signal);
    const text = data?.detail?.response ?? data?.response ?? data?.answer;
    if (typeof text !== "string" || !text.trim())
      throw new MairaProviderError(
        "invalid_response",
        "Asha returned no usable reply. Please try again.",
      );
    return {
      text: text.trim(),
      model: profile.model,
      profileName: profile.name,
      task,
      elapsedMs: Math.max(0, now() - started),
      fallback: false,
    };
  }

  // Start (or reuse) profile discovery early so it overlaps other request
  // setup. Errors are deliberately ignored: ask() repeats the lookup and
  // reports a sanitized error if discovery is still unavailable.
  function warm() {
    if (!configured()) return;
    profiles().catch(() => {});
  }

  /**
   * Whether MAIRA accepts the key and has a profile for each task, asked of the service itself (at most
   * once a minute) without sending a question. Codes and task names only: no key, ID or upstream text.
   */
  function check() {
    if (checked && now() - checked.at < CHECK_TTL_MS) return checked.result;
    const result = (async () => {
      if (!configured()) return { ok: false, code: "not_configured", tasks: {} };
      try {
        const available = await profiles({ fresh: true });
        const tasks = Object.fromEntries(Object.keys(ROUTES).map((task) => [task, choose(available, task).match]));
        const ok = Object.values(tasks).some((match) => match !== "missing");
        return { ok, code: ok ? null : "model_unavailable", tasks };
      } catch (error) {
        return { ok: false, code: error?.code ?? "unknown", tasks: {} };
      }
    })();
    checked = { at: now(), result };
    return result;
  }

  return { ask, warm, check, configured, last: () => last, kind: "maira" };
}
