// Loaded into a test server with `node --import`: MAIRA's address answers from here instead of the
// internet, as the file ASHA_FAKE_MAIRA says ({ "mode": "ok" | "rejected" | "down" | "hiccup" }).
// Nothing in the app knows about it, so the app's own provider code is what is being tested.
import fs from "node:fs";

const real = globalThis.fetch;
const file = process.env.ASHA_FAKE_MAIRA;
let asked = 0;
if (file)
  globalThis.fetch = async (url, options) => {
    if (!String(url?.url ?? url).startsWith("https://api.recommender.gigalogy.com/")) return real(url, options);
    const { mode } = JSON.parse(fs.readFileSync(file, "utf8"));
    if (mode === "down") throw new TypeError("fetch failed");
    const key = new Headers(options.headers).get("api-key");
    if (mode === "rejected" || key !== "test-key") return Response.json({ detail: "bad key" }, { status: 401 });
    if (options.method === "GET")
      return Response.json({ detail: { response: { profiles: [["ashagemini", "gemini-flash-latest"], ["Asgagpt", "gpt-5.6-sol"], ["Asgaclaude", "claude-opus-4-8"]].map(([name, model], i) => ({ id: `profile-${i}`, name, model })) } } });
    if (mode === "hiccup" && asked++ % 2 === 0) return new Response(null, { status: 502 });
    const { conversation_metadata: about } = JSON.parse(options.body);
    const answer = about.task === "speech"
      ? { candidate: "red rabbit", alternatives: [], question: "Did you say red rabbit?" }
      : { reply: "Maira here. EyeSpeak lets you choose words by looking at them.", source_ids: [], tool_calls: [] };
    return Response.json({ detail: { response: JSON.stringify(answer) } });
  };
