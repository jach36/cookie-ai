import { offerPickup } from "./pickup-link.mjs";
import {
  findRequest
} from "../inventory/requests/repository.mjs";

import {
  createTextMessage
} from "./messages.mjs";

import {
  SESSION_STATES
} from "./session.mjs";

import {
  INVENTORY_POLICY
} from "../inventory/policies.mjs";

import {
  generatePickupResponse
} from "../ai/conversation/pickup-response.mjs";

const POLL_INTERVAL = 1000;

function delay(milliseconds) {
  return new Promise(resolve => {
    setTimeout(resolve, milliseconds);
  });
}

export function buildInventoryReply(request) {
  const responses = [];

  for (const item of request.items) {
    const { flavor, quantity } = item;

    const label = /s$/i.test(flavor) ? flavor : flavor + " cookies";
    const answer = request.response?.[flavor];

    if (!answer) {
      responses.push(
        `I couldn't confirm the ${flavor} count.`
      );

      continue;
    }

    const exact =
      answer.confirmation?.exactQuantity;

    if (answer.status === "SOLD_OUT" || exact === 0) {
      responses.push(
        `I'm sorry, the ${label} are sold out.`
      );

    } else if (exact != null) {
      responses.push(
        `${exact === 1 ? 'There is' : 'There are'} ${exact} ${exact === 1 ? label.replace(/s$/, '') : label} left.`
      );

    } else if (answer.status === "SUFFICIENT") {
      responses.push(
        `There are enough ${label} for ${quantity}.`
      );

    } else if (answer.status === "INSUFFICIENT") {
      responses.push(
        `There aren't enough ${label} for ${quantity}.`
      );

    } else {
      responses.push(
        `I couldn't confirm the ${flavor} count.`
      );
    }
  }

  return [
    "I just checked with the bakery.",
    ...responses
  ].join(" ");
}

export function buildConfirmedReply(request, conversation, now, options) {
  const offer = offerPickup(request, conversation, now, options);
  if (offer) return buildInventoryReply(request) + " " + offer;
  const hasAvailability = request.items.some(({ flavor, quantity }) => {
    const answer = request.response?.[flavor];
    const exact = answer?.confirmation?.exactQuantity;
    return exact != null ? exact >= quantity : answer?.status === "SUFFICIENT";
  });
  const pickup = generatePickupResponse({ conversation, now, hasAvailability });
  return [buildInventoryReply(request), pickup].filter(Boolean).join(" ");
}

export async function waitForInventoryResponse({
  db,
  session,
  socket,
  requestId
}) {
  const startedAt = Date.now();

  const deadline =
    startedAt + INVENTORY_POLICY.requestTimeout;

  const isActive = () =>
    session.state !== SESSION_STATES.ENDED &&
    session.pendingRequestId === requestId &&
    socket.readyState === 1;

  while (isActive()) {
    if (session.state === SESSION_STATES.PROCESSING) {
        await delay(100);
        continue;
    }
    const request = await findRequest(
      db,
      requestId
    );

    if (session.state === SESSION_STATES.PROCESSING) {
        await delay(100);
        continue;
    }

    if (!isActive()) {
      return;
    }

    if (
      request &&
      request.callId !== session.callSid
    ) {
      throw new Error(
        "Inventory request belongs to another caller"
      );
    }

    const timedOut = Date.now() >= deadline;

    if (
      request?.status === "PENDING" &&
      !timedOut
    ) {
      await delay(POLL_INTERVAL);
      continue;
    }

    let reply;

    if (request?.status === "COMPLETED") {
      reply = buildConfirmedReply(request, session.conversation, session.simulationTime ?? new Date(), session.options);
    } else if (request?.status === "CANCELLED") {
      session.pendingRequestId = null;
      session.state = SESSION_STATES.LISTENING;
      return;

    } else {
      reply =
        "I'm sorry, I couldn't get a confirmation from the bakery in time.";
    }

    if (!isActive()) {
      return;
    }

    session.pendingRequestId = null;

    session.state = SESSION_STATES.SPEAKING;

    socket.send(
      JSON.stringify(
        createTextMessage(reply)
      )
    );

    session.conversation.lastResponse = reply;

    session.lastActivity = Date.now();

    session.state = SESSION_STATES.LISTENING;

    console.log("Inventory response delivered", {
      requestId,
      waitTimeMs: Date.now() - startedAt
    });

    return;
  }
}

