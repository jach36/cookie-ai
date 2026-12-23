import { detectIntent } from "./intent/intent.mjs";
import { routeIntents } from "./actions/router.mjs";
import { executeTools } from "./actions/executor.mjs";
import { generateConversationResponse } from "./conversation/response.mjs";
import { resolveContext } from "./conversation/context.mjs";
import {
  createConversation,
  updateConversation,
} from "./conversation/memory.mjs";

export async function processMessage(
  message,
  now = new Date(),
  conversation = createConversation()
) {
  const start = performance.now();

  const contextualIntent = resolveContext(
    message,
    conversation
  );

  const detected =
    contextualIntent ?? await detectIntent(message);

  const routed = routeIntents(detected);

  const executed = await executeTools(routed, now);

  const response = generateConversationResponse(executed);

  const duration = performance.now() - start;

  const result = {
    message,
    detected,
    routed,
    executed,
    response,
    source: contextualIntent ? "CONTEXT" : "DETECTION",
    latency: {
      milliseconds: Math.round(duration),
      seconds: Number((duration / 1000).toFixed(2)),
    },
  };

  updateConversation(conversation, result);

  return result;
}