import { createProvider } from "./providers/provider.mjs";
import { answerOffer } from "../voice/pickup-link.mjs";
import { repairTurn } from "./conversation/repair.mjs";
import { knowledgeReply } from "./knowledge.mjs";
import { interpretTasks } from "./intent/tasks.mjs";
import { routeIntents } from "./actions/router.mjs";
import { executeTools } from "./actions/executor.mjs";
import {generateConversationResponse, formatMenuAnswer} from "./conversation/response.mjs";
import {createConversation} from "./conversation/memory.mjs";
import {nextAssist, isAssist} from "./conversation/recovery.mjs";
import {detectSmallTalk} from "./conversation/small-talk.mjs";
import {generateReply} from "./conversation/generate-reply.mjs";
import {generatePickupResponse, generateArrivalResponse} from "./conversation/pickup-response.mjs";
import {interpretArrival} from "./intent/arrival.mjs";
import { MENU } from "../business/menu.mjs";
import {
  catalogAnswerForMessage, getCatalog, isCatalogPriceQuestion, syncCatalog,
} from "../square/catalog.mjs";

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
    callOptions,
    env = callOptions?.env,
    now = new Date(),
    inventoryNow = now,
    model = "llama3.2:3b",
    baseUrl = "http://ollama:11434",
    signal,
    ctx = null,
    catalogDeps = null
  } = {}
) {
  const start = performance.now();
  const ai = createProvider(env, {model, baseUrl});
  const offerAnswer = await answerOffer(conversation, message, callOptions);
  if (offerAnswer?.response) {
    const { response, transfer } = offerAnswer;
    conversation.lastResponse = response;
    conversation.history = [...conversation.history, { customer: message, assistant: response, timestamp: now.getTime() }].slice(-6);
    return { message, response, transfer, source: "CONTEXT", responseSource: "OFFER", boundaryState: "NORMAL",
      executed: { results: [] }, latency: { milliseconds: Math.round(performance.now() - start) } };
  }
  if (conversation.awaitingFullMenu) {
    delete conversation.awaitingFullMenu;
    if (/^(?:yes|yeah|yep|sure|please|go ahead|full list|the full list|all of them|the rest|rest)\b/i.test(message.trim()) || /\bfull list\b/i.test(message)) {
      const response = formatMenuAnswer(MENU, { full: true });
      conversation.lastResponse = response;
      conversation.history = [...conversation.history, { customer: message, assistant: response, timestamp: now.getTime() }].slice(-6);
      return { message, response, source: "CONTEXT", responseSource: "MENU", boundaryState: "NORMAL",
        executed: { results: [] }, latency: { milliseconds: Math.round(performance.now() - start) } };
    }
  }
  // Deterministic Square catalog answers: no model call, no live fetch.
  // With no snapshot yet, kick off the first sync in the background and
  // fall through to normal behavior for this turn.
  if (db && env?.SQUARE_ACCESS_TOKEN && isCatalogPriceQuestion(message)) {
    try {
      const snapshot = await getCatalog(db);
      if (!snapshot) {
        const sync = (catalogDeps?.syncCatalog ?? syncCatalog)(
          env, db, "lazy", catalogDeps ?? {})
          .catch((error) => console.error("Square catalog lazy sync failed", error));
        if (ctx?.waitUntil) ctx.waitUntil(sync);
      } else {
        const catalogAnswer = catalogAnswerForMessage(snapshot, message, MENU);
        if (catalogAnswer) {
          conversation.lastResponse = catalogAnswer;
          conversation.history = [...conversation.history,
            { customer: message, assistant: catalogAnswer, timestamp: now.getTime() }].slice(-6);
          return { message, response: catalogAnswer, source: "CATALOG",
            responseSource: "CATALOG", boundaryState: "NORMAL",
            executed: { results: [] },
            latency: { milliseconds: Math.round(performance.now() - start) } };
        }
      }
    } catch (error) {
      console.error("Square catalog lookup failed", error);
    }
  }
  const previousStock = conversation.activeTasks?.filter(item => item.intent === "CHECK_INVENTORY") ?? [];
  const hasArrivalContext =
    conversation.pickup?.awaitingArrivalTime ||
    conversation.focus === "ARRIVAL";

  const arrival = hasArrivalContext
    ? interpretArrival(message, now)
    : null;

const smallTalkType = detectSmallTalk(message);

let detected;

if (offerAnswer?.recheck) {
  conversation.activeTasks = [offerAnswer.recheck];
  detected = {intents: conversation.activeTasks, source:"CONTEXT"};
} else if (arrival) {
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
  try {
    detected = await interpretTasks(message, baseUrl, model, conversation, signal, ai);
  } catch (error) {
    if (signal?.aborted) throw error;
    detected = { intents: [{ intent: "UNKNOWN" }], source: "UNAVAILABLE" };
  }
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

  // The earlier staff answer covered a different package. Request confirmation
  // for the new quantity even if the cache would satisfy a casual stock check.
  if (offerAnswer?.recheck) {
    const action = routed.actions.find(item => item.type === "CHECK_STOCK");
    if (action) action.forceConfirmation = true;
  }
  const executed = await executeTools(
    routed,
    now,
    db,
    conversation.callId,
    inventoryNow
  );

const hasKnowledge = Boolean(detected.knowledge?.length);
if (hasKnowledge) conversation.smallTalkCount = 0;
const isGeneralConversation = !hasKnowledge &&
  detected.intents.length === 1 &&
  detected.intents[0].intent === "GENERAL";

const boundaryState = evaluateBoundary(
  conversation,
  detected,
  smallTalkType
);

let response;
let responseSource;

if (detected.clarification) {
  response = detected.clarification;
  responseSource = "CLARIFICATION";
  conversation.focus = "CHECK_INVENTORY";
  if (conversation.pickup) conversation.pickup.awaitingArrivalTime = false;
} else if (arrival) {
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
    ai,
    signal
  });

  response = generated.response;
  responseSource = generated.source;

} else {
  response =
    generateConversationResponse(executed, previousStock, conversation) || nextAssist(conversation);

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

  const pending = executed.results.find(item => item.requestId);
  if (pending) conversation.pendingCart = pending.data.items;
  const needsRepair = isAssist(response) || (executed.results.length === 0 &&
    routed.clarifications.some(item => item.type === "UNKNOWN_FLAVOR"));
  // Classifier failed/timed out (UNAVAILABLE): skip the repair model call so
  // the caller hears the deterministic fallback right away.
  const classifierFailed = detected.source === "UNAVAILABLE";
  if (!hasKnowledge && needsRepair && !classifierFailed && !smallTalkType && !/^(?:cancel|start over|never ?mind|forget it)[.! ]*$/i.test(message)) {
    response = await repairTurn(message, conversation, { ai, signal, classifierFailed });
    responseSource = "REPAIR";
  } else if (!smallTalkType) {
    delete conversation.repair;
  }
  if (hasKnowledge) {
    const answer = knowledgeReply(detected.knowledge);
    const other = isAssist(response) ? "" : response;
    response = [answer, other].filter(Boolean).join(" ");
    responseSource = other ? "KNOWLEDGE_AND_TOOLS" : "KNOWLEDGE";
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
