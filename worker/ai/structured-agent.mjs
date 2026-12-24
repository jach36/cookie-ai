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

import {
  detectSmallTalk
} from "./conversation/small-talk.mjs";

import {
  generateReply
} from "./conversation/generate-reply.mjs";

import {
  evaluateBoundary,
  getBoundaryResponse,
  BOUNDARY_STATES
} from "./conversation/boundaries.mjs";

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

const smallTalkType = detectSmallTalk(message);

const detected = smallTalkType
  ? {
      intents: [
        {
          intent: "GENERAL"
        }
      ],
      source: "SMALL_TALK"
    }
  : await interpretTasks(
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

const isGeneralConversation =
  detected.intents.length === 1 &&
  detected.intents[0].intent === "GENERAL";

const boundaryState = evaluateBoundary(
  conversation,
  detected,
  smallTalkType
);

let response;
let responseSource;

if (boundaryState !== BOUNDARY_STATES.NORMAL) {
  response = getBoundaryResponse(boundaryState);

  responseSource = "BOUNDARY";

  if (boundaryState === BOUNDARY_STATES.END) {
    executed.results.push({
      type: "END_CALL",
      success: true,
      endCall: true
    });
  }

} else if (isGeneralConversation) {
  const generated = await generateReply({
    message,
    category: smallTalkType ?? "CASUAL",
    conversation,
    model,
    baseUrl
  });

  response = generated.response;
  responseSource = generated.source;

} else {
  response =
    generateConversationResponse(executed) || ASSIST;

  responseSource = "BUSINESS_LOGIC";
}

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
    responseSource,
    boundaryState,
    smallTalkCount: conversation.smallTalkCount,
    latency: {
      milliseconds,
      seconds: milliseconds / 1000
    }
  };
}
