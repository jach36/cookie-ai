import { getBusinessHours } from "../business/hours.mjs";

export function getCallGreeting(now = new Date()) {
  const hours = getBusinessHours("today", now);

  let schedule;

  if (hours.status === "HOLIDAY_UNCONFIRMED") {
    schedule = "Our holiday hours have not been confirmed yet.";
  } else if (hours.openingHour == null) {
    schedule = "The shop is closed today.";
  } else {
    const formatHour = hour =>
      hour === 12 ? "noon" :
      hour === 0 ? "midnight" :
      `${hour % 12} ${hour < 12 ? "AM" : "PM"}`;

    schedule = `Today's hours are ${formatHour(hours.openingHour)} to ${formatHour(hours.closingHour)}.`;
  }

  return `Hi, this is the great cookie. ${schedule} You can ask me anything! Do you have a custom order?`;
}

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

