import { recordStaffReply } from "../ai/conversation/memory.mjs";
import { offerPickup } from "./pickup-link.mjs";
import {
  findRequest
} from "../inventory/requests/repository.mjs";

import {
  createTextMessage
} from "./messages.mjs";

import {
  SESSION_STATES, captureTurn
} from "./session.mjs";

import {
  INVENTORY_POLICY
} from "../inventory/policies.mjs";

import {
  generatePickupResponse
} from "../ai/conversation/pickup-response.mjs";
import { guardRepeatedResponse } from "../ai/conversation/repeat-guard.mjs";

const POLL_INTERVAL = 1000;

// Spoken while the caller waits on staff, so a long check isn't dead air.
// The 30s line deliberately does not offer a transfer: a "yes" reply would
// land in the normal prompt path mid-wait with no state tying it to the
// offer, so it could be misread. The wait itself times out at 45s
// (INVENTORY_POLICY.requestTimeout) with an apology.
export const INVENTORY_WAIT_FILLERS = Object.freeze([
  { delayMs: 12000, text: "Still checking with the team — hang tight." },
  { delayMs: 30000, text: "Almost there — thanks for your patience." },
]);

// Schedule wait fillers for one pending request. A filler only speaks while
// that exact request is still pending and the caller is still just waiting
// (not mid-turn, not interrupted, call not ended). Returns a cancel function
// the listener calls when the wait resolves for any reason.
export function scheduleInventoryWaitFillers({
  session,
  socket,
  requestId,
  fillers = INVENTORY_WAIT_FILLERS,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
}) {
  const timers = fillers.map(({ delayMs, text }) =>
    setTimeoutFn(() => {
      if (
        session.state === SESSION_STATES.WAITING_EMPLOYEE &&
        session.pendingRequestId === requestId &&
        socket.readyState === 1
      ) {
        socket.send(JSON.stringify(createTextMessage(text)));
        session.lastActivity = Date.now();
      }
    }, delayMs)
  );
  return () => timers.forEach(timer => clearTimeoutFn(timer));
}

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
  requestId,
  fillers,
  pollIntervalMs = POLL_INTERVAL
}) {
  const startedAt = Date.now();
  const cancelFillers = scheduleInventoryWaitFillers({
    session, socket, requestId, fillers
  });

  try {
  return await waitForInventoryResult({
    db, session, socket, requestId, startedAt, pollIntervalMs
  });
  } finally {
    // Resolve, timeout, interrupt-driven state change, or error: no filler
    // may speak after this wait is over.
    cancelFillers();
  }
}

async function waitForInventoryResult({
  db,
  session,
  socket,
  requestId,
  startedAt,
  pollIntervalMs
}) {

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
      await delay(pollIntervalMs);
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

    reply = guardRepeatedResponse(session.lastSpokenResponse, reply, {
      orderChannel: session.conversation.orderChannel,
    });
    session.lastSpokenResponse = reply;
    captureTurn(session, "cookie", reply);
    socket.send(
      JSON.stringify(
        createTextMessage(reply)
      )
    );

    recordStaffReply(session.conversation,reply,request?.status==="COMPLETED");

    session.lastActivity = Date.now();

    session.state = SESSION_STATES.LISTENING;

    console.log("Inventory response delivered", {
      requestId,
      waitTimeMs: Date.now() - startedAt
    });

    return;
  }
}

