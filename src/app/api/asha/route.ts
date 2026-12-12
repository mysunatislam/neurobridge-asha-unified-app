import handler from "@/server/handlers/asha.js";
import { toRouteHandler } from "@/server/node-adapter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Asha tries one cloud route, then the alternate route, then answers from its
// own guide (48 s in all, asha-orchestrator.js). The handler gets 52 s, inside
// the 55 s the client waits and the 60 s the function may run.
const route = toRouteHandler(handler, { timeoutMs: 52000 });
export { route as GET, route as POST, route as OPTIONS };
