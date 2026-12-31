import { bakeryAnswer } from "../training/bakery-knowledge.mjs";
import { approvedGuidance } from "../training/decisions.mjs";
import { contextualReply, expandSubject, rememberSubject } from "./conversation/awareness.mjs";
import { recoverStock } from "./intent/stock-recovery.mjs";
import { retrieveHint } from "../training/rag.mjs";
import { createProvider } from "./providers/provider.mjs";
import {
  answerOffer, offerCheckoutLink, offerWebsiteLink, offerStoreCart,
} from "../voice/pickup-link.mjs";
import { hoursRangeAnswer } from "../business/hours.mjs";
import {
  formatPrice, looksLikeOrder, makeReadyOrder, orderChannel,
  parseOrderRequest, parseQuantity,
} from "../square/checkout.mjs";
import { guardRepeatedResponse } from "./conversation/repeat-guard.mjs";
import { repairTurn } from "./conversation/repair.mjs";
import { knowledgeReply } from "./knowledge.mjs";
import { interpretTasks } from "./intent/tasks.mjs";
import { routeIntents } from "./actions/router.mjs";
import { executeTools } from "./actions/executor.mjs";
import {generateConversationResponse, formatMenuAnswer} from "./conversation/response.mjs";
import { customOrderHandoff, wantsToEndCall } from "./intent/signals.mjs";
import { createConversation, rememberTurn } from "./conversation/memory.mjs";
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

// "How do I order?" is a next-step question, not a request for every
// pickup/shipping rule. Ask the channel once, then give the short
// answer plus a link-text offer. Detail (notice periods, address,
// order numbers) is answered only when asked.
const ORDER_HOW_TO =
  /\b(?:how (?:do|can|would) i (?:place )?(?:an )?order|how to order|place an order|place my order|ordering online|order online|can i order online)\b/i;
const CHANNEL_ONLY = /^(?:okay[.! ]+|ok[.! ]+)?(?:pick ?up|pickup|ship|shipping|shipped)[.! ]*$/i;

function orderChannelIn(message) {
  if (/\bpick ?up\b/i.test(message)) return "pickup";
  if (/\bship(?:ping|ped)?\b/i.test(message)) return "shipping";
  return null;
}

function orderFlowReply(message, conversation, callOptions) {
  const channel = orderChannelIn(message);
  const asksHow = ORDER_HOW_TO.test(message);
  const answeringChannel = conversation.awaitingOrderChannel && channel;
  const repeatingChannel = conversation.orderChannel && CHANNEL_ONLY.test(message.trim());

  if (!asksHow && !answeringChannel && !repeatingChannel) {
    if (conversation.awaitingOrderChannel && !channel) {
      delete conversation.awaitingOrderChannel;
    }
    return null;
  }

  if (!channel) {
    conversation.awaitingOrderChannel = true;
    return "You can order online for pickup or shipping. Which would you like?";
  }

  delete conversation.awaitingOrderChannel;
  conversation.orderChannel = channel;
  const base = channel === "pickup"
    ? "Order online at iversoncookies.com, at least three hours ahead."
    : "Order online at iversoncookies.com for shipping.";
  const offer = offerWebsiteLink(conversation, callOptions, channel);
  return offer ? `${base} ${offer}` : base;
}

// "What are your hours?" gets the full range for the day asked —
// "We're open 10 AM to 8 PM today." — never just the closing time.
// Only sole-topic hours questions take this path; "how late are you
// open?" and multi-part questions keep their existing answers.
function hoursRangeReply(message, now) {
  const text = message.toLowerCase().trim();
  if (!/\bhours\b/.test(text)) return null;
  if (/\b(menu|flavou?rs?|price|cost|order|pick ?up|ship|cookies?|platter|address|where)\b/.test(text)) {
    return null;
  }
  if (text.split(/\s+/).length > 9) return null;
  const day =
    text.match(/\b(next weekend|this weekend|weekend|next week|regular hours)\b/)?.[1] ??
    text.match(/\b(christmas eve|christmas day|christmas|new year's eve|new years eve|new year's day|new years day|new year|independence day|fourth of july|july fourth)\b/)?.[1] ??
    text.match(/\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?(?:\s+\d{4})?\b|\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/)?.[0] ??
    (() => {
      const weekday = text.match(
        /\b(next|this)?\s*(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b/);
      if (!weekday) return "today";
      if (/^(today|tomorrow)$/.test(weekday[2])) return weekday[2];
      const name = weekday[2][0].toUpperCase() + weekday[2].slice(1);
      return weekday[1] ? `${weekday[1]} ${name}` : name;
    })();
  const response = hoursRangeAnswer(day, now);
  return response ? {response,day} : null;
}

// Specific-order checkout: "12 snickerdoodles for pickup" confirms
// item/quantity/price from the catalog snapshot and offers to text a
// Square checkout link with that exact variation loaded. Ambiguity
// gets one short question; no match falls back to the website link.
async function checkoutOrderReply(message, conversation, callOptions, snapshot, now) {
  const pending = conversation.pendingCheckout;
  let parsed = null;

  if (pending) {
    if (/^(?:cancel|never ?mind|forget it|no|no thanks)[.! ]*$/i.test(message.trim())) {
      delete conversation.pendingCheckout;
      return "No problem — nothing ordered.";
    }
    const item = snapshot.items.find((i) => i.id === pending.itemId);
    if (!item) {
      delete conversation.pendingCheckout;
    } else if (pending.options) {
      const words = message.toLowerCase();
      const scored = pending.options.map((option, index) => {
        const nameWords = (option.variation.name ?? "").toLowerCase()
          .replace(/[^a-z ]/g, " ").split(/\s+/).filter(Boolean);
        let score = nameWords.filter((w) => words.includes(w)).length;
        if (words.includes(formatPrice(
          option.variation.priceCents * option.lineQuantity).slice(1))) score += 2;
        if (index === 0 && /\bfirst\b/.test(words)) score += 2;
        if (index === 1 && /\bsecond\b/.test(words)) score += 2;
        return { option, score };
      }).sort((a, b) => b.score - a.score);
      const choice = scored[0].score > 0 && scored[0].score > (scored[1]?.score ?? 0)
        ? scored[0].option : null;
      if (!choice) {
        return `Which one — ${pending.options.map((o) =>
          `${o.variation.name} for ${formatPrice(o.variation.priceCents * o.lineQuantity)}`
        ).join(", or ")}?`;
      }
      delete conversation.pendingCheckout;
      parsed = makeReadyOrder(item, pending.quantity, "pickup", choice);
    } else {
      const channel = orderChannel(message) ?? pending.channel;
      const quantity = parseQuantity(message) ?? pending.quantity;
      if (channel === "shipping") {
        delete conversation.pendingCheckout;
        parsed = { kind: "shipping", item, quantity };
      } else if (!channel) {
        return "Pickup or shipping?";
      } else if (!quantity) {
        return `How many ${item.name} were you thinking?`;
      } else {
        delete conversation.pendingCheckout;
        parsed = parseOrderRequest(snapshot,
          `${quantity} ${item.name} for ${channel}`);
      }
    }
  }

  if (!parsed) {
    if (!looksLikeOrder(message)) return null;
    parsed = parseOrderRequest(snapshot, message);
    // Only take over when the order is specific enough; vague wants
    // ("I want some snickerdoodles") keep the inventory flow.
    const specific = ["ready", "ambiguous", "shipping"].includes(parsed.kind) ||
      (parsed.kind === "need-channel" && parsed.quantity) ||
      (parsed.kind === "need-quantity" && parsed.channel) ||
      (parsed.kind === "no-match" && parsed.quantity && parsed.channel);
    if (!specific) return null;
  }

  switch (parsed.kind) {
    case "ready": {
      const offer = offerCheckoutLink(conversation, callOptions, parsed, now);
      if (offer) return offer;
      const website = offerWebsiteLink(conversation, callOptions, "pickup");
      return website
        ? `${parsed.summary}. Order at iversoncookies.com. ${website}`
        : `${parsed.summary}. You can order at iversoncookies.com.`;
    }
    case "ambiguous": {
      conversation.pendingCheckout = {
        itemId: parsed.item.id, quantity: parsed.quantity,
        channel: parsed.channel, options: parsed.options,
      };
      return `For ${parsed.quantity} ${parsed.item.name}, did you mean ` +
        parsed.options.map((o) =>
          `${o.variation.name} for ${formatPrice(o.variation.priceCents * o.lineQuantity)}`
        ).join(", or ") + "?";
    }
    case "need-channel":
      conversation.pendingCheckout = {
        itemId: parsed.item.id, quantity: parsed.quantity, channel: null,
      };
      return "Pickup or shipping?";
    case "need-quantity":
      conversation.pendingCheckout = {
        itemId: parsed.item.id, quantity: null, channel: parsed.channel,
      };
      return `How many ${parsed.item.name} were you thinking?`;
    case "shipping": {
      const website = offerWebsiteLink(conversation, callOptions, "shipping");
      const base = "For shipping, order on the website so shipping " +
        "calculates right.";
      return website ? `${base} ${website}` : `${base} It's iversoncookies.com.`;
    }
    case "no-match": {
      // The shipping snapshot often has a "Regular" box without a pack count.
      // Only an unambiguous in-store flavor can use the in-store pickup price.
      if (parsed.channel === "pickup" && parsed.item && parsed.quantity &&
          !/\b(?:and|or|plus|instead|not|without|except|allergy|free)\b|[,;&$]/i.test(message)) {
        const name = parsed.item.name.replace(/\s*\(sugar cookies\)/i,"")
          .replace(/\bcookies?\b/gi,"").replace(/\s+/g," ").trim();
        const flavor = MENU.find(f=>f.toLowerCase()===name.toLowerCase());
        const stated = message.toLowerCase().replace(/[^a-z ]/g," ").replace(/\s+/g," ").trim();
        if (flavor && (pending?.itemId === parsed.item.id || stated.includes(flavor.toLowerCase()))) {
          const question = offerStoreCart(conversation,callOptions,[{flavor,quantity:parsed.quantity}],now);
          if (question) return question;
        }
      }
      const website = offerWebsiteLink(
        conversation, callOptions, parsed.channel ?? "pickup");
      const base = parsed.item
        ? `I can't set that exact order up by text. ` +
          `You can order ${parsed.item.name} at iversoncookies.com.`
        : "I couldn't find that on the menu. " +
          "You can see everything at iversoncookies.com.";
      return website ? `${base} ${website}` : base;
    }
    default:
      return null;
  }
}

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
    catalogDeps = null,
    planTurn = null
  } = {}
) {
  const start = performance.now();
  const ai = createProvider(env, {model, baseUrl});
  if(env?.REVIEW_LESSONS_ENABLED==="true") ai.guidance=text=>approvedGuidance(db,text);
  ai.retrieveHint = text => conversation.aiQuotaExceeded ? "" : retrieveHint(db,env,text);
  if(ai.name==="cloudflare"){
    const generate=ai.generate;
    ai.generate=async input=>{
      if(conversation.aiQuotaExceeded) throw Error("Workers AI quota exhausted");
      try { return await generate(input); }
      catch(error){
        if(!signal?.aborted && (error?.code===4006 || /daily free allocation|quota exceeded|\b4006\b/i.test(error?.message ?? ""))){
          conversation.aiQuotaExceeded=true;
          console.warn("Workers AI quota exhausted. Using local rules for this call.");
        }
        throw error;
      }
    };
  }

  // Every response leaves through here: never repeat the previous
  // Cookie turn verbatim, and keep history/lastResponse in sync.
  const priorTasks = conversation.activeTasks ?? [];
  const finish = (result) => {
    const response = result.detected?.stockRecovery || result.detected?.menuOffer || result.detected?.products?.length ? result.response : guardRepeatedResponse(
      conversation.lastResponse, result.response,
      { message, orderChannel: conversation.orderChannel });
    rememberSubject(conversation,result);
    rememberTurn(conversation,message,response,result,now.getTime(),priorTasks);
    const milliseconds = Math.round(performance.now() - start);
    return { ...result, message, response,
      latency: { milliseconds, seconds: milliseconds / 1000 } };
  };

  if (wantsToEndCall(message)) {
    delete conversation.repair;
    delete conversation.offer;
    return finish({response:"Thanks for calling. Goodbye!",source:"CONTEXT",responseSource:"GOODBYE",
      detected:{intents:[{intent:"GOODBYE"}]},boundaryState:"NORMAL",
      executed:{results:[{type:"END_CALL",success:true,endCall:true}]}});
  }
  if (conversation.completedTasks?.length && !conversation.activeTasks?.length && !conversation.offer &&
      /^(?:no[.,! ]+)?(?:you(?: already)? answered (?:it|that|my question)|that answers (?:it|my question))[.,! ]*(?:thank you|thanks)?[.! ]*$/i.test(message.trim())) {
    delete conversation.repair;
    return finish({response:"You're welcome!",source:"CONTEXT",responseSource:"ACKNOWLEDGMENT",
      boundaryState:"NORMAL",executed:{results:[]}});
  }
  if (customOrderHandoff(message, conversation)) {
    return finish({
      response:"I'll try connecting you now.", source:"CONTEXT", responseSource:"CUSTOM_ORDER",
      detected:{intents:[{intent:"TRANSFER"}]}, boundaryState:"NORMAL",
      executed:{results:[{type:"REQUEST_TRANSFER",success:true}]}
    });
  }
  const followup=contextualReply(conversation,message);
  if(followup) return finish(followup);
  const offerAnswer = await answerOffer(conversation, message, callOptions);
  if (offerAnswer?.response) {
    return finish({ response: offerAnswer.response, linkSent:offerAnswer.linkSent, transfer: offerAnswer.transfer,
      source: "CONTEXT", responseSource: "OFFER", boundaryState: "NORMAL",
      executed: { results: [] } });
  }
  const hoursReply = hoursRangeReply(message, now);
  if (hoursReply) {
    return finish({ response: hoursReply.response, hoursDay: hoursReply.day, source: "CONTEXT",
      responseSource: "HOURS", boundaryState: "NORMAL",
      executed: { results: [] } });
  }
  if (!conversation.pendingCheckout && !offerAnswer?.recheck) {
    const answer=await bakeryAnswer(db,message,ai,signal);
    if(answer) return finish({response:answer,source:"KNOWLEDGE",responseSource:"BAKERY_ANSWER",
      boundaryState:"NORMAL",executed:{results:[]}});
  }
  // Specific-order checkout links, from the catalog snapshot only.
  if (db && env?.SQUARE_ACCESS_TOKEN &&
      (conversation.pendingCheckout || looksLikeOrder(message))) {
    try {
      const snapshot = await getCatalog(db);
      if (!snapshot) {
        const sync = (catalogDeps?.syncCatalog ?? syncCatalog)(
          env, db, "lazy", catalogDeps ?? {})
          .catch((error) => console.error("Square catalog lazy sync failed", error));
        if (ctx?.waitUntil) ctx.waitUntil(sync);
      } else {
        const checkoutReply = await checkoutOrderReply(
          message, conversation, callOptions, snapshot, now);
        if (checkoutReply) {
          return finish({ response: checkoutReply, source: "CATALOG",
            responseSource: "CHECKOUT", boundaryState: "NORMAL",
            executed: { results: [] } });
        }
      }
    } catch (error) {
      console.error("Square checkout lookup failed", error);
    }
  }
  const orderReply = orderFlowReply(message, conversation, callOptions);
  if (orderReply) {
    return finish({ response: orderReply, source: "CONTEXT",
      responseSource: "ORDER", boundaryState: "NORMAL",
      executed: { results: [] } });
  }
  if (conversation.awaitingFullMenu && !conversation.flavorSuggestion) {
    delete conversation.awaitingFullMenu;
    if (/^(?:yes|yeah|yep|sure|please|go ahead|full list|the full list|all of them|the rest|rest)\b/i.test(message.trim()) || /\bfull list\b/i.test(message)) {
      const response = formatMenuAnswer(MENU, { full: true });
      return finish({ response, source: "CONTEXT", responseSource: "MENU",
        boundaryState: "NORMAL", executed: { results: [] } });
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
          return finish({ response: catalogAnswer, source: "CATALOG",
            responseSource: "CATALOG", boundaryState: "NORMAL",
            executed: { results: [] } });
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

const smallTalkType = conversation.flavorSuggestion ? null : detectSmallTalk(message);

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
    detected = recoverStock(message,conversation) ?? await planTurn?.(ai) ?? await interpretTasks(message, baseUrl, model, conversation, signal, ai, now);
    if (detected.controls?.includes("RECAP") && detected.recapText) {
      return finish({detected, response:detected.recapText, source:detected.source,
        responseSource:"RECAP", boundaryState:"NORMAL", executed:{results:[]}});
    }
  } catch (error) {
    if (signal?.aborted) throw error;
    detected = recoverStock(message,conversation,true) ?? { intents: [{ intent: "UNKNOWN" }], source: "UNAVAILABLE" };
  }
}

if (!arrival) {
  const businessIntent = detected.intents.find(
    item =>
      !["GENERAL", "UNKNOWN"].includes(item.intent)
  );

  if (businessIntent) {
    if (businessIntent.intent==="CHECK_INVENTORY") delete conversation.pendingSpeech;
    conversation.focus = businessIntent.intent;

    if (conversation.pickup) {
      conversation.pickup.awaitingArrivalTime = false;
    }
  }
}
signal?.throwIfAborted();

  if(env?.RELAY_AGENT==="tools" && detected.intents.some(i=>i.intent==="MENU")) {
    detected.menuOffer=true;
    detected.intents=detected.intents.filter(i=>i.intent!=="MENU");
  }
  const routed = routeIntents(detected, env);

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

const hasKnowledge = Boolean(detected.knowledge?.length || detected.products?.length || detected.menuOffer);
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
    const checkout = inventoryResult.data.results.every(i=>i.status==="RECENTLY_AVAILABLE") &&
      offerStoreCart(conversation,callOptions,inventoryResult.data.items,now);
    const pickupReply = checkout || generatePickupResponse({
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
  if (pending) {
    conversation.pendingCart = pending.data.items;
    conversation.pendingCached = pending.data.results.filter(i=>i.status==="RECENTLY_AVAILABLE").map(i=>i.flavor);
  }
  const needsRepair = isAssist(response) || (executed.results.length === 0 &&
    routed.clarifications.some(item => item.type === "UNKNOWN_FLAVOR"));
  // Classifier failed/timed out (UNAVAILABLE): skip the repair model call so
  // the caller hears the deterministic fallback right away.
  const classifierFailed = detected.source === "UNAVAILABLE";
  if(classifierFailed){
    const item=previousStock.at(-1) ?? conversation.draft?.at(-1);
    response=item?.flavor ? "I heard "+(item.quantity ? item.quantity+" " : "")+item.flavor+". What would you like to change or check?" :
      item?.quantity ? "Which flavor did you want for the "+item.quantity+" cookies?" :
      "I missed part of that. Could you say it another way?";
    responseSource="REPAIR";
  } else if (!hasKnowledge && needsRepair && !classifierFailed && !smallTalkType && !/^(?:cancel|start over|never ?mind|forget it)[.! ]*$/i.test(message)) {
    response = await repairTurn(message, conversation, { ai, signal, classifierFailed });
    responseSource = "REPAIR";
  } else if (!smallTalkType) {
    delete conversation.repair;
  }
  if (hasKnowledge) {
    const detail=detected.knowledge?.length && !detected.menuOffer && !detected.products?.length && !detected.intents.length && expandSubject(conversation,message,detected.knowledge);
    if(detail) return finish(detail);
    const answer = [knowledgeReply(detected.knowledge ?? [],message),...(detected.products ?? [])].filter(Boolean).join(" ");
    const other = isAssist(response) ? "" : response;
    const menuAddress="The menu is at Iverson Cookies dot com.";
    const canOffer=!conversation.offer && !pending && !routed.clarifications.length && !other.endsWith("?");
    const menu=detected.menuOffer && canOffer ? offerWebsiteLink(conversation,callOptions,"menu") : null;
    const intro=detected.menuOffer && !menu ? menuAddress : "";
    response = [answer, intro, other, menu].filter(Boolean).join(" ");
    responseSource = other ? "KNOWLEDGE_AND_TOOLS" : "KNOWLEDGE";
  }

  return finish({
    detected,
    routed,
    executed,
    response,
    source: detected.source,
    responseSource,
    boundaryState,
    smallTalkCount: conversation.smallTalkCount,
  });
}
