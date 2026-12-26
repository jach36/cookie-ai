import { interpretTasks } from "./intent/tasks.mjs";
import { routeIntents } from "./actions/router.mjs";
import { executeTools } from "./actions/executor.mjs";
import {generateConversationResponse} from "./conversation/response.mjs";
import {createConversation} from "./conversation/memory.mjs";
import {ASSIST} from "./conversation/recovery.mjs";
import {detectSmallTalk} from "./conversation/small-talk.mjs";
import {generateReply} from "./conversation/generate-reply.mjs";
import {generatePickupResponse, generateArrivalResponse} from "./conversation/pickup-response.mjs";
import {interpretArrival} from "./intent/arrival.mjs";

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
    inventoryNow = now,
    model = "llama3.2:3b",
    baseUrl = "http://ollama:11434",
    signal
  } = {}
) {
  const start = performance.now();
  const previousStock = conversation.activeTasks?.filter(item => item.intent === "CHECK_INVENTORY") ?? [];
  const hasArrivalContext =
    conversation.pickup?.awaitingArrivalTime ||
    conversation.focus === "ARRIVAL";

  const arrival = hasArrivalContext
    ? interpretArrival(message, now)
    : null;

const smallTalkType = detectSmallTalk(message);

let detected;

if (arrival) {
  detected = {
    intents: [],
    source: "ARRIVAL_CONTEXT"
  };

} else if (smallTalkType) {
  detected = {
    intents: [
      {
        intent: "GENERAL"
      }
    ],
    source: "SMALL_TALK"
  };

} else {
  detected = await interpretTasks(
    message,
    baseUrl,
    model,
    conversation,
    signal
  );
}

if (!arrival) {
  const businessIntent = detected.intents.find(
    item =>
      !["GENERAL", "UNKNOWN"].includes(item.intent)
  );

  if (businessIntent) {
    conversation.focus = businessIntent.intent;

    if (conversation.pickup) {
      conversation.pickup.awaitingArrivalTime = false;
    }
  }
}
signal?.throwIfAborted();

  const routed = routeIntents(detected);

  const executed = await executeTools(
    routed,
    now,
    db,
    conversation.callId,
    inventoryNow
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

if (arrival) {
  response = generateArrivalResponse({
    arrival,
    conversation,
    now
  });

  responseSource = "PICKUP_POLICY";

  conversation.smallTalkCount = 0;
  conversation.boundaryWarning = false;

} else if (boundaryState !== BOUNDARY_STATES.NORMAL) {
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
    baseUrl,
    signal
  });

  response = generated.response;
  responseSource = generated.source;

} else {
  response =
    generateConversationResponse(executed, previousStock) || ASSIST;

  responseSource = "BUSINESS_LOGIC";

  const inventoryResult =
    executed.results.find(
      result =>
        result.type === "CHECK_STOCK" &&
        result.success
    );

  // Acknowledge frustration once, without changing the result or promising stock.
  if (!conversation.acknowledgedFrustration &&
      /\b(?:frustrat(?:ed|ing)|disappointed|wasted (?:a |my )?trip|drove .{0,50}sold out)\b/i.test(message) &&
      (inventoryResult || executed.clarifications.some(item => ["ASK_QUANTITY", "ASK_FLAVOR"].includes(item.type)))) {
    conversation.acknowledgedFrustration = true;
    response = "I'm sorry about that. " + response.replace(/^Sure! /, "");
  }

  const hasCachedAvailability =
    inventoryResult?.data?.results?.some(
      item => item.status === "RECENTLY_AVAILABLE"
    );

  if (
    hasCachedAvailability &&
    !inventoryResult.data.requiresEmployee
  ) {
    const pickupReply = generatePickupResponse({
      conversation,

      now,

      hasAvailability: true,

      closingAlreadyMentioned:
        inventoryResult.data.closingSoon
    });

    response = [
      response,
      pickupReply
    ]
      .filter(Boolean)
      .join(" ");
  }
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
