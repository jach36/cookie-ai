import { callOptions } from "./pickup-link.mjs";
import { CALL_GREETING, INCOMING_EVENTS, createTextMessage, createEndMessage } from "./messages.mjs";
import { SESSION_STATES, initializeSession, cleanupVoiceSession, cancelActiveTurn, startVoiceTurn } from "./session.mjs";
import { runStructuredAgent } from "../ai/structured-agent.mjs";
import { waitForInventoryResponse } from "./inventory-listener.mjs";
import { cancelRequest } from "../inventory/requests/repository.mjs";
import { getBusinessStatus } from "../business/hours.mjs";

const CONNECTING = "I'll try connecting you now.";
const CANT_TRANSFER = "I can't transfer this call right now.";
const CLOSED_TRANSFER =
  "The bakery is closed right now, so I can't connect you to a person. " +
  "Our regular hours are Monday through Saturday, 10 AM to 7 PM, " +
  "and Sunday, noon to 5 PM Eastern.";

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
      return handleInterrupt(event, session);

    case INCOMING_EVENTS.DTMF:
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
    CALL_GREETING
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

  // Ignore incomplete speech transcripts
  if (event.last !== true) {
    return;
  }

  const message = event.voicePrompt;

  if (typeof message !== "string" || !message.trim()) {
    return;
  }

  // Initialize conversation turn
  session.state = SESSION_STATES.PROCESSING;
  session.interrupted = false;

  const controller = startVoiceTurn(session);

  const currentTurn = ++session.turnId;

  const start = performance.now();

  try {
    // Create an isolated copy of conversation memory
    const conversation = structuredClone(
      session.conversation
    );

    // Run Cookie's structured AI agent
    const result = await runStructuredAgent(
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
      spoken = spoken.includes(CANT_TRANSFER)
        ? spoken.replace(CANT_TRANSFER, CONNECTING)
        : spoken.includes(CONNECTING)
          ? spoken
          : CONNECTING;
    } else if (transferRequested && business.isOpen === false) {
      spoken = spoken.includes(CANT_TRANSFER)
        ? spoken.replace(CANT_TRANSFER, CLOSED_TRANSFER)
        : spoken.includes(CONNECTING)
          ? spoken.replace(CONNECTING, CLOSED_TRANSFER)
          : CLOSED_TRANSFER;
    } else if (transferRequested && !session.options?.transfer) {
      spoken = spoken.includes(CONNECTING)
        ? spoken.replace(CONNECTING, CANT_TRANSFER)
        : spoken;
    }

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
    if (session.abortController === controller) {
        session.abortController = null;
    }

    if (controller.signal.aborted) {
        console.log("Voice turn intentionally cancelled", {
        turnId: currentTurn
        });

        return;
    }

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
function handleInterrupt(event, session) {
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
}