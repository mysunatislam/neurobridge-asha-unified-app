import { storageProvider } from "../lib/common.js";
import { createLlmProvider } from "../lib/llm-provider.js";

const provider = createLlmProvider();

/**
 * GET /api/health?check=ai also asks the AI service whether it accepts this server's key and has the
 * profiles Asha needs. It sends no question and nothing about anyone, runs at most once a minute, and
 * answers with fixed codes only. "backup" means MAIRA can't answer and the backup route is set up.
 */
export async function aiStatus(from = provider) {
  if (typeof from.check !== "function") return { status: from.configured() ? "online" : "offline", backupConfigured: false };
  const { ok, code, tasks } = await from.check();
  return { status: ok ? "online" : from.backup ? "backup" : "offline", backupConfigured: !!from.backup, maira: { ok, code, tasks } };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const ai = req.query?.check === "ai" ? { ai: await aiStatus() } : {};
  res.json({
    ...ai,
    service: "NeuroBridge Asha",
    version: "1.0.0",
    cloudConfigured: !!(
      process.env.MAIRA_API_KEY && process.env.MAIRA_PROJECT_KEY
    ),
    caregiverConfigured: !!(
      (process.env.SUPABASE_URL &&
        (process.env.SUPABASE_SECRET_KEY ||
          process.env.SUPABASE_SERVICE_ROLE_KEY)) ||
      process.env.BLOB_READ_WRITE_TOKEN
    ),
    // The store that is really in use, not one worked out from the
    // environment: the in-memory store used to be reported as "blob".
    storageProvider,
    pushConfigured: !!process.env.VAPID_PRIVATE_KEY,
    llmProvider: ["ollama", "maira-local"].includes(process.env.ASHA_LLM_PROVIDER)
      ? process.env.ASHA_LLM_PROVIDER
      : "maira",
  });
}
