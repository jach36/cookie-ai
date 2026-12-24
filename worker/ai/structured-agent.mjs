import { interpretTasks } from "./intent/tasks.mjs";

import { routeIntents } from "./actions/router.mjs";

import { executeTools } from "./actions/executor.mjs";

import {
  generateConversationResponse
} from "./conversation/response.mjs";

import {
  createConversation
} from "./conversation/memory.mjs";

import {
  ASSIST
} from "./conversation/recovery.mjs";

export async function runStructuredAgent(
  message,
  {
    conversation = createConversation(),
    db = null,
    now = new Date(),
    model = "llama3.2:3b",
    baseUrl = "http://ollama:11434"
  } = {}
) {
  const start = performance.now(); 

  const detected = await interpretTasks(
    message,
    baseUrl,
    model,
    conversation
  );

  const routed = routeIntents(detected);

  const executed = await executeTools(
    routed,
    now,
    db,
    conversation.callId
  );

  const response =
    generateConversationResponse(executed) || ASSIST;

  conversation.history.push({
    customer: message,
    assistant: response,
    timestamp: now.getTime()
  });

  conversation.history =
    conversation.history.slice(-6);

  conversation.lastResponse = response;
  conversation.updatedAt = now.getTime();

  const milliseconds = Math.round(
    performance.now() - start
  );

  return {
    message,
    detected,
    routed,
    executed,
    response,
    source: detected.source,
    latency: {
      milliseconds,
      seconds: milliseconds / 1000
    }
  };
}
