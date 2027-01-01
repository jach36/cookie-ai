import { callOptions } from "./pickup-link.mjs";
import { rememberSpoken, trimHistory } from "../ai/conversation/memory.mjs";
import { getCallGreeting, INCOMING_EVENTS, createTextMessage, createEndMessage } from "./messages.mjs";
import { SESSION_STATES, initializeSession, cleanupVoiceSession, cancelActiveTurn, startVoiceTurn, captureTurn, captureFlag } from "./session.mjs";
import { runHybridAgent } from "../ai/hybrid.mjs";
import { runStructuredAgent } from "../ai/structured-agent.mjs";
import { waitForInventoryResponse } from "./inventory-listener.mjs";
import { cancelRequest } from "../inventory/requests/repository.mjs";
import { getBusinessStatus } from "../business/hours.mjs";
import { guardRepeatedResponse } from "../ai/conversation/repeat-guard.mjs";

export const CONNECTING = "Sure thing — connecting you to the shop now, one moment.";
const CANT_TRANSFER = "I can't transfer this call right now.";
const CLOSED_TRANSFER =
  "The bakery is closed right now, so I can't connect you to a person. " +
  "We're open Monday through Saturday, 10 AM to 8 PM, " +
  "and Sunday, noon to 6 PM.";

// Other modules (pickup-link, response copy) phrase the transfer outcome
// their own way, and that copy changes independently. Recognize every known
// variant — old and new — so the spoken line can be normalized to what will
// actually happen on this call.
const CONNECTING_VARIANTS = [CONNECTING, "I'll try connecting you now."];
const CANT_TRANSFER_VARIANTS = [
  CANT_TRANSFER,
  "I can't connect a live agent on this line yet.",
  "I can't connect you from this line yet.",
];

// Rewrite a transfer response to `target`, replacing whichever known
// connecting/can't-transfer phrasing it contains. With no known phrasing,
// `fallback` decides: the target alone, or the original text untouched.
export function applyTransferCopy(spoken, target, { fallbackToTarget = true } = {}) {
  for (const variant of [...CONNECTING_VARIANTS, ...CANT_TRANSFER_VARIANTS]) {
    if (spoken.includes(variant)) {
      return spoken.replace(variant, target);
    }
  }
  return fallbackToTarget ? target : spoken;
}

export const TURN_ACK_DELAY_MS = 800;
export const TURN_ACK = "Hmm, one sec.";
export const INTERRUPT_ACK_DELAY_MS = 1500;
export const INTERRUPT_ACK = "Go ahead.";

// Speak `text` after `delayMs` unless cancelled first or `shouldSend`
// turns false (turn answered/interrupted, caller spoke, call ended).
// Returns the cancel function. Timers are injectable for tests.
export function scheduleDelayedText({
  session,
  socket,
  text,
  delayMs,
  shouldSend,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
}) {
  let timer = setTimeoutFn(() => {
    timer = null;
    if (
      socket.readyState === 1 &&
      session.state !== SESSION_STATES.ENDED &&
      (!shouldSend || shouldSend())
    ) {
      socket.send(JSON.stringify(createTextMessage(text)));
      session.lastActivity = Date.now();
    }
  }, delayMs);
  return () => {
    if (timer !== null) {
      clearTimeoutFn(timer);
      timer = null;
    }
  };
}

function clearInterruptAck(session) {
  session.interruptAckCancel?.();
  session.interruptAckCancel = null;
}

async function cancelInventoryRequest(db, requestId) {
  if (!db || !requestId) {
    return;
  }

  try {
    await cancelRequest(db, requestId);

    console.log("Inventory request cleanup completed", {
      requestId
    });

  } catch (error) {
    console.error(
      "Failed to cancel inventory request:",
      error.message
    );
  }
}

// Route incoming WebSocket events
export async function handleVoiceEvent(
  event,
  session,
  socket,
  db
) {
  session.lastActivity = Date.now();

  switch (event.type) {
    case INCOMING_EVENTS.SETUP:
      return handleSetup(event, session, socket);

    case INCOMING_EVENTS.PROMPT:
      return handlePrompt(event, session, socket, db);

    case INCOMING_EVENTS.INTERRUPT:
      return handleInterrupt(event, session, socket);

    case INCOMING_EVENTS.DTMF:
      clearInterruptAck(session);
      console.log("Keypad input received");
      break;

    case INCOMING_EVENTS.ERROR:
      console.error("ConversationRelay error");
      break;

    default:
      console.warn("Unknown voice event:", event.type);
  }
}

// Initialize a new voice session
function handleSetup(event, session, socket) {
  initializeSession(session, event);
  session.options = callOptions(session.env, !session.simulator, event.from);
  session.capture = {
    caller: event.from ?? null, startedAt: Date.now(),
    transcript: [], flags: {},
  };
  const greetingText = getCallGreeting(event.simulationTime ? new Date(event.simulationTime) : new Date());
  session.conversation.opening = greetingText;
  session.lastSpokenResponse = greetingText;
  captureTurn(session, "cookie", greetingText);

  if (session.simulator && event.simulationTime) {
    const time = new Date(event.simulationTime);

    if (!Number.isNaN(time.getTime())) {
        session.simulationTime = time;
    }
  }

  console.log(
    "Voice session initialized:",
    session.sessionId
  );

  const greeting = createTextMessage(
    greetingText
  );

  socket.send(JSON.stringify(greeting));
}

// Process incoming customer speech
async function handlePrompt(event, session, socket, db) {
  // Validate session
  if (!session.sessionId) {
    throw new Error("Session not initialized");
  }

  if (session.state === SESSION_STATES.ENDED) {
    return;
  }

  // The caller is speaking (even a partial transcript): never talk over
  // them with a pending interrupt acknowledgement.
  clearInterruptAck(session);

  // Ignore incomplete speech transcripts
  if (event.last !== true) {
    return;
  }

  const message = event.voicePrompt;
  if (typeof message === "string" && message.trim()) {
    captureTurn(session, "caller", message);
  }

  if (typeof message !== "string" || !message.trim()) {
    return;
  }

  // Initialize conversation turn
  session.state = SESSION_STATES.PROCESSING;
  session.interrupted = false;

  const controller = startVoiceTurn(session);

  const currentTurn = ++session.turnId;

  const start = performance.now();

  // Instant acknowledgement if this turn takes a while, so a slow model
  // isn't dead air. Cancelled as soon as the agent answers (fast turns
  // never hear it); the guard also drops it if the caller interrupts or
  // a newer turn supersedes this one.
  const cancelTurnAck = scheduleDelayedText({
    session,
    socket,
    text: TURN_ACK,
    delayMs: TURN_ACK_DELAY_MS,
    shouldSend: () =>
      currentTurn === session.turnId &&
      !session.interrupted &&
      session.state === SESSION_STATES.PROCESSING,
  });

  try {
    // Create an isolated copy of conversation memory
    const conversation = structuredClone(
      session.conversation
    );

    // Keep the caller's final speech even if a later utterance supersedes this
    // turn. A successful commit replaces this with the same turn plus its reply.
    session.conversation.history.push({customer:message,assistant:null,timestamp:Date.now()});
    trimHistory(session.conversation);

    const runAgent = ["hybrid","tools"].includes(session.env?.RELAY_AGENT) ? runHybridAgent : runStructuredAgent;
    const result = await runAgent(
        message,
        {
            conversation,
            callOptions: session.options,
            signal: controller.signal,

            db,

            now: session.simulationTime ?? new Date(),

            inventoryNow: new Date()
        }
    );

    // Answered: the ack must not follow the real response (including
    // during any inventory wait that follows it).
    cancelTurnAck();

    if (session.abortController === controller) {
        session.abortController = null;
    }

    // Discard outdated or interrupted responses
    const inventoryRequest =
        result.executed.results.find(item => item.requestId);

        const isOutdated =
        currentTurn !== session.turnId ||
        session.interrupted ||
        session.state === SESSION_STATES.ENDED ||
        socket.readyState !== 1;

        if (isOutdated) {
        console.log("Discarding outdated AI response");

        if (inventoryRequest) {
            await cancelInventoryRequest(
            db,
            inventoryRequest.requestId
            );
        }

        return;
        }

    // Commit updated conversation memory
    session.conversation = conversation;
    session.lastActivity = Date.now();

    const previousRequestId = session.pendingRequestId;

    const inventoryResult =
    result.executed.results.find(
        item => item.type === "CHECK_STOCK" && item.success
    );

    if (inventoryResult) {
    const newRequestId =
        inventoryRequest?.requestId ?? null;

    session.pendingRequestId = newRequestId;

    if (
        previousRequestId &&
        previousRequestId !== newRequestId
    ) {
        console.log("Replacing inventory request", {
        previousRequestId,
        newRequestId
        });

        await cancelInventoryRequest(
        db,
        previousRequestId
        );

        if (
        currentTurn !== session.turnId ||
        session.state === SESSION_STATES.ENDED ||
        socket.readyState !== 1
        ) {
        if (
            newRequestId &&
            session.pendingRequestId === newRequestId
        ) {
            session.pendingRequestId = null;

            await cancelInventoryRequest(
            db,
            newRequestId
            );
        }

        return;
        }
    }

    if (newRequestId) {
        console.log("Employee confirmation requested", {
        sessionId: session.sessionId,
        requestId: newRequestId
        });
    }
    }
    session.state = SESSION_STATES.SPEAKING;

    // Live-agent transfer: only hand off when a target number is
    // configured and the bakery is open. Otherwise keep the session
    // alive and say so honestly instead of promising a connection.
    const transferRequested =
      result.transfer === true ||
      result.executed.results.some(item => item.type === "REQUEST_TRANSFER");
    const business = getBusinessStatus(session.simulationTime ?? new Date());
    const willTransfer = Boolean(
      transferRequested && session.options?.transfer && business.isOpen
    );

    let spoken = result.response;
    if (transferRequested && willTransfer) {
      spoken = applyTransferCopy(spoken, CONNECTING);
    } else if (transferRequested && business.isOpen === false) {
      spoken = applyTransferCopy(spoken, CLOSED_TRANSFER);
    } else if (transferRequested && !session.options?.transfer) {
      // Keep the agent's own explanation (e.g. the shop number) unless it
      // promised a connection that won't happen.
      spoken = applyTransferCopy(spoken, CANT_TRANSFER, { fallbackToTarget: false });
    }

    if (transferRequested) captureFlag(session, "transferRequested");
    if (willTransfer) captureFlag(session, "transferred");
    if (inventoryRequest?.requestId) captureFlag(session, "inventoryRequested");
    if (result.responseSource === "REPAIR") captureFlag(session, "unresolved");
    if (result.executed.results.some(item => item.endCall)) {
      captureFlag(session, "resolved");
    }
    // Session-level guard: transfer copy and other spoken rewrites
    // must not repeat the previous Cookie turn either.
    // An explicit readback should repeat the actual quantities every time.
    if (result.responseSource !== "RECAP" && !result.detected?.stockRecovery) spoken = guardRepeatedResponse(session.lastSpokenResponse, spoken, {
      message, orderChannel: session.conversation.orderChannel,
    });
    session.lastSpokenResponse = spoken;
    rememberSpoken(session.conversation,spoken);
    captureTurn(session, "cookie", spoken);

    // Send Cookie's response
    const response = createTextMessage(spoken);

    socket.send(JSON.stringify(response));

    if (willTransfer) {
      await cleanupVoiceSession(session, db);

      if (socket.readyState === 1) {
        socket.send(
          JSON.stringify(
            createEndMessage({
              reason: "live_agent",
              summary: message.trim().slice(0, 200),
            })
          )
        );
      }

      return;
    }

    // Log performance metrics
    console.log({
      turnId: currentTurn,
      detection: result.source,
      route: result.path ?? "structured",
      generation: result.responseSource,
      boundary: result.boundaryState,
      latencyMs: Math.round(
        performance.now() - start
      )
    });

    // Check whether the conversation should end
    const shouldEnd = result.executed.results.some(
      item => item.endCall
    );

    if (shouldEnd) {
        await cleanupVoiceSession(session, db);

        if (socket.readyState === 1) {
            socket.send(
            JSON.stringify(createEndMessage())
            );
        }

        return;
    }

    // Wait for the next customer message
    session.state = session.pendingRequestId
        ? SESSION_STATES.WAITING_EMPLOYEE
        : SESSION_STATES.LISTENING;
    if (inventoryRequest?.requestId) {
        const requestId = inventoryRequest.requestId;

        try {
            await waitForInventoryResponse({
            db,
            session,
            socket,
            requestId
            });

        } catch (error) {
            console.error(
            "Inventory listener failed:",
            error.message
            );

            if (
            session.pendingRequestId === requestId &&
            session.state !== SESSION_STATES.ENDED &&
            socket.readyState === 1
            ) {
            session.pendingRequestId = null;

            session.state = SESSION_STATES.LISTENING;

            socket.send(
                JSON.stringify(
                createTextMessage(
                    "I'm sorry, I couldn't finish checking with the bakery."
                )
                )
            );
            }
        }
    }

  } catch (error) {
    cancelTurnAck();

    if (session.abortController === controller) {
        session.abortController = null;
    }

    if (controller.signal.aborted) {
        console.log("Voice turn intentionally cancelled", {
        turnId: currentTurn
        });

        return;
    }

    captureFlag(session, "error");
    console.error(
        "Voice processing failed:",
        error.message
  );

    // Ignore errors from outdated turns
    if (
      currentTurn !== session.turnId ||
      session.state === SESSION_STATES.ENDED
    ) {
      return;
    }

    session.state = SESSION_STATES.LISTENING;

    socket.send(
      JSON.stringify(
        createTextMessage(
          "I'm sorry, could you say that again?"
        )
      )
    );
  }
}

// Handle customer interruptions
function handleInterrupt(event, session, socket) {
  if (
    !session.sessionId ||
    session.state === SESSION_STATES.ENDED
  ) {
    return;
  }

  session.interrupted = true;

  cancelActiveTurn(session);

  // Invalidate any pending AI responses
  session.turnId++;

  session.state = SESSION_STATES.LISTENING;

  console.log("Caller interrupted Cookie");

  // If the caller then goes quiet, invite them to continue instead of
  // leaving silence. Any prompt (even partial), keypad input, a delivered
  // inventory answer, or call end cancels/suppresses it, so Cookie never
  // talks over the caller.
  clearInterruptAck(session);
  const turnId = session.turnId;
  const pendingRequestId = session.pendingRequestId;
  session.interruptAckCancel = scheduleDelayedText({
    session,
    socket,
    text: INTERRUPT_ACK,
    delayMs: INTERRUPT_ACK_DELAY_MS,
    shouldSend: () =>
      session.turnId === turnId &&
      session.interrupted &&
      session.state === SESSION_STATES.LISTENING &&
      session.pendingRequestId === pendingRequestId,
  });
}