export const CALL_GREETING =
  "Hi, this is the great cookie. " +
  "You can ask me anything! Do you have a custom order?";

export const INCOMING_EVENTS = Object.freeze({
  SETUP: "setup",
  PROMPT: "prompt",
  INTERRUPT: "interrupt",
  DTMF: "dtmf",
  ERROR: "error"
});

export const OUTGOING_EVENTS = Object.freeze({
  TEXT: "text",
  END: "end"
});

export function createTextMessage(
  text,
  last = true
) {
  if (typeof text !== "string" || !text.trim()) {
    throw new Error(
      "A non-empty text response is required"
    );
  }

  return {
    type: OUTGOING_EVENTS.TEXT,
    token: text,
    last
  };
}

export function createEndMessage(handoffData) {
  const message = {
    type: OUTGOING_EVENTS.END
  };

  if (handoffData != null && handoffData !== "") {
    message.handoffData = typeof handoffData === "string"
      ? handoffData
      : JSON.stringify(handoffData);
  }

  return message;
}

