import {createConversation} from "../ai/conversation/memory.mjs";
import {cancelRequest} from "../inventory/requests/repository.mjs";
import { captureConversation } from "../training/capture.mjs";

// Training-loop capture: accumulate the transcript on the session;
// saved once at cleanup. Simulator sessions are excluded.
export function captureTurn(session, role, text) {
  if (!session.capture || !text?.trim()) return;
  session.capture.transcript.push({ role, text: text.trim(), at: Date.now() });
}
export function captureFlag(session, key, value = true) {
  if (session.capture) session.capture.flags[key] = value;
}

export const SESSION_STATES = Object.freeze({
  CONNECTED: "CONNECTED",
  LISTENING: "LISTENING",
  PROCESSING: "PROCESSING",
  WAITING_EMPLOYEE: "WAITING_EMPLOYEE",
  SPEAKING: "SPEAKING",
  ENDED: "ENDED"
});

export function createVoiceSession() {
  return {
    sessionId: null,

    callSid: null,

    simulationTime: null,

    simulator: false,

    state: SESSION_STATES.CONNECTED,

    conversation: createConversation(),

    pendingRequestId: null,

    interrupted: false,

    turnId: 0,
    
    abortController: null,

    createdAt: Date.now(),

    lastActivity: Date.now()
  };
}

export function initializeSession(session, event) {
  if (!event.sessionId || !event.callSid) {
    throw new Error("Invalid setup event");
  }

  if (session.sessionId) {
    throw new Error("Session already initialized");
  }

  session.sessionId = event.sessionId;

  session.callSid = event.callSid;

  session.conversation.callId = event.callSid;

  session.state = SESSION_STATES.LISTENING;

  session.lastActivity = Date.now();

  return session;
}

export async function cleanupVoiceSession(
  session,
  db,
  ctx = session.ctx ?? null
) {
  session.state = SESSION_STATES.ENDED;

  if (session.capture) session.capture.flags.callerHungUp = true;
  if (session.capture && !session.captureSaved && !session.simulator) {
    session.captureSaved = true;
    // Register with waitUntil AND await: on websocket close there is
    // no response keeping the Worker alive, so a bare fire-and-forget
    // insert is lost when the isolate is terminated. saveConversation
    // never throws, so awaiting cannot break teardown.
    await captureConversation(db, {
      id: session.callSid || undefined,
      channel: "voice",
      caller: session.capture.caller,
      startedAt: session.capture.startedAt,
      transcript: session.capture.transcript,
      flags: session.capture.flags,
    }, ctx, session.env);
  }

  cancelActiveTurn(session);

  session.interrupted = true;

  session.turnId++;

  const requestId = session.pendingRequestId;

  session.pendingRequestId = null;

  if (!requestId || !db) {
    return;
  }

  try {
    await cancelRequest(db, requestId);

    console.log(
      "Pending inventory request cleanup completed:",
      requestId
    );

  } catch (error) {
    console.error(
      "Inventory cancellation failed:",
      error.message
    );
  }
}

export function cancelActiveTurn(session) {
  const controller = session.abortController;

  if (controller && !controller.signal.aborted) {
    controller.abort();

    console.log("Active AI request cancelled", {
      sessionId: session.sessionId,
      turnId: session.turnId
    });
  }

  session.abortController = null;
}

export function startVoiceTurn(session) {
  cancelActiveTurn(session);

  const controller = new AbortController();

  session.abortController = controller;

  return controller;
}
