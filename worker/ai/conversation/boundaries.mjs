export const BOUNDARY_STATES = Object.freeze({
  NORMAL: "NORMAL",
  REDIRECT: "REDIRECT",
  WARNING: "WARNING",
  END: "END"
});

const LIMITS = Object.freeze({
  redirect: 3,
  warning: 5,
  end: 6
});

export function evaluateBoundary(
  conversation,
  detected,
  smallTalkType
) {
  conversation.smallTalkCount ??= 0;

  const isGeneral =
    detected.intents.length === 1 &&
    detected.intents[0].intent === "GENERAL";

  const hasBusinessIntent =
    detected.intents.some(item =>
      !["GENERAL", "UNKNOWN"].includes(item.intent)
    );

  if (hasBusinessIntent) {
    conversation.smallTalkCount = 0;
    conversation.boundaryWarning = false;

    return BOUNDARY_STATES.NORMAL;
  }

  const awaitingDetails =
    conversation.activeTasks?.some(item =>
      item.intent === "CHECK_INVENTORY" &&
      (!item.flavor ||
        (!item.quantity && !item.dollarAmount))
    );

  const exemptTypes = [
    "THANK_YOU",
    "NEGATIVE_REPLY",
    "EMOTIONAL"
  ];

  if (
    !isGeneral ||
    awaitingDetails ||
    exemptTypes.includes(smallTalkType)
  ) {
    conversation.boundaryWarning = false;
    return BOUNDARY_STATES.NORMAL;
  }

  conversation.smallTalkCount++;

  const count = conversation.smallTalkCount;

  if (
    count >= LIMITS.end &&
    conversation.boundaryWarning
  ) {
    return BOUNDARY_STATES.END;
  }

  if (count >= LIMITS.warning) {
    conversation.boundaryWarning = true;
    return BOUNDARY_STATES.WARNING;
  }

  if (count >= LIMITS.redirect) {
    return BOUNDARY_STATES.REDIRECT;
  }

  return BOUNDARY_STATES.NORMAL;
}

const BOUNDARY_RESPONSES = {
  REDIRECT: [
    "Is there anything I can check for you?",
    "Was there something about the shop I could help with?",
    "I'm happy to help with cookie questions."
  ],

  WARNING: [
    "I'm mostly good for cookie questions — anything I can check for you before we wrap up?"
  ],

  END: [
    "Thanks for calling Iverson Cookies. Have a good one.",
    "I appreciate you calling. Enjoy the rest of your day."
  ]
};

export function getBoundaryResponse(state, conversation) {
  const responses = BOUNDARY_RESPONSES[state];

  if (!responses?.length) {
    return null;
  }

  // Avoid repeating the last boundary line when the caller state is
  // available; otherwise keep the original random pick.
  if (conversation) {
    const lastIndex = responses.indexOf(conversation.lastBoundaryResponse);
    const selected = responses[(lastIndex + 1) % responses.length];
    conversation.lastBoundaryResponse = selected;
    return selected;
  }

  const index = Math.floor(
    Math.random() * responses.length
  );

  return responses[index];
}
