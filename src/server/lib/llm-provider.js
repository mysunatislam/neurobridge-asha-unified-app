import { createMairaProvider } from "./maira-provider.js";
import { createOllamaProvider } from "./ollama-provider.js";
import { createGatewayProvider } from "./gateway-provider.js";

// Failures where the cloud never produced an answer; a local model may try.
// Invalid requests, cancellations and refusals are never retried elsewhere.
const RETRY_LOCALLY = new Set([
  "connection_failed",
  "timeout",
  "provider_unavailable",
  "provider_busy",
  "profiles_unavailable",
  "not_configured",
]);

// MAIRA failures the backup cloud route may answer instead (a rejected or
// missing MAIRA key included, since the backup has its own key).
const RETRY_ON_GATEWAY = new Set([...RETRY_LOCALLY, "credentials_rejected", "model_unavailable", "invalid_response"]);

// After MAIRA fails, skip it for a while so each reply does not wait on a call
// that is likely to fail again: 10 minutes for a rejected key, 2 for an outage.
const SKIP_REJECTED_MS = 10 * 60 * 1000;
const SKIP_UNAVAILABLE_MS = 2 * 60 * 1000;
const SKIP_UNAVAILABLE = new Set(["timeout", "connection_failed", "provider_unavailable", "profiles_unavailable"]);
// With a backup ready, MAIRA gets a shorter wait (loading its profiles and a second try included),
// and the backup what is left of the request's time, but always enough to answer in.
const MAIRA_MS_WITH_BACKUP = 15000;
const BACKUP_MS_AT_LEAST = 10000;
const REQUEST_MS = 25000;

/**
 * MAIRA first; the backup route (Gemini or Vercel AI Gateway) when MAIRA could not answer. A backup
 * answer carries `mairaCode`, why MAIRA did not give it, so that nobody has to guess who answered.
 */
function withGatewayBackup(maira, gateway, now = Date.now) {
  if (!gateway.configured()) return maira;
  let skipUntil = -Infinity;
  let skippedFor = null;
  return {
    kind: "maira",
    configured: () => true,
    backup: true,
    warm: () => maira.warm(),
    check: () => maira.check(),
    last: () => maira.last(),
    async ask(request) {
      const deadline = now() + (Number(request?.timeoutMs) || REQUEST_MS);
      const viaBackup = async (mairaCode) => ({
        ...(await gateway.ask({ ...request, timeoutMs: Math.max(BACKUP_MS_AT_LEAST, deadline - now()) })),
        mairaCode,
      });
      if (!maira.configured()) return viaBackup("not_configured");
      const timeoutMs = Math.min(Number(request?.timeoutMs) || MAIRA_MS_WITH_BACKUP, MAIRA_MS_WITH_BACKUP);
      if (now() < skipUntil) {
        try {
          return await viaBackup(skippedFor);
        } catch (error) {
          // The backup is down too. MAIRA may have recovered since, so it is asked after all;
          // a rejected key will not have changed.
          if (skippedFor === "credentials_rejected" || !RETRY_ON_GATEWAY.has(error?.code) || request?.signal?.aborted || deadline - now() < 3000) throw error;
          const answer = await maira.ask({ ...request, timeoutMs: Math.min(timeoutMs, deadline - now()) });
          skipUntil = -Infinity;
          return answer;
        }
      }
      try {
        return await maira.ask({ ...request, timeoutMs });
      } catch (error) {
        if (!RETRY_ON_GATEWAY.has(error?.code) || request?.signal?.aborted) throw error;
        // Only the error code: no prompt, no key.
        console.warn("maira failed, using backup", error?.code);
        skippedFor = error?.code;
        if (error?.code === "credentials_rejected") skipUntil = now() + SKIP_REJECTED_MS;
        else if (SKIP_UNAVAILABLE.has(error?.code)) skipUntil = now() + SKIP_UNAVAILABLE_MS;
        return viaBackup(error?.code);
      }
    },
  };
}

/**
 * ASHA_LLM_PROVIDER selects who answers:
 *   maira (default)  Gigalogy MAIRA cloud routing (Gemini, Claude, GPT)
 *   ollama           local small models only; nothing leaves the computer
 *   maira-local      cloud first, local model when the cloud is unreachable
 */
export function createLlmProvider({
  env = process.env,
  fetchImpl = fetch,
  now = Date.now,
} = {}) {
  const mode = String(env.ASHA_LLM_PROVIDER || "maira").toLowerCase();
  const maira = createMairaProvider({ env, fetchImpl, now });
  const cloud = withGatewayBackup(maira, createGatewayProvider({ env, fetchImpl, now }), now);
  if (mode === "maira") return cloud;
  const local = createOllamaProvider({ env, fetchImpl, now });
  if (mode === "ollama") return local;
  if (mode !== "maira-local") return cloud;
  return {
    kind: "maira-local",
    configured: () => true,
    backup: true,
    warm: () => cloud.warm(),
    check: () => cloud.check(),
    last: () => cloud.last(),
    async ask(request) {
      if (!cloud.configured())
        return { ...(await local.ask(request)), fallback: true };
      try {
        return await cloud.ask(request);
      } catch (error) {
        if (!RETRY_LOCALLY.has(error?.code) || request?.signal?.aborted)
          throw error;
        return { ...(await local.ask(request)), fallback: true };
      }
    },
  };
}
