const MAX_HISTORY = 6;

export function createConversation() {
  return {
    history: [],
    pendingClarifications: [],
    inventoryRequests: [],
    lastResponse: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    pickup: {
        awaitingArrivalTime: false,
        arrivalMinutes: null,
        arrivalStatus: null,
        reservationPolicyExplained: false,
        closingWarningGiven: false
    },
    focus: null,
  };
}

export function updateConversation(conversation, result) {
  conversation.history.push({
    customer: result.message,
    assistant: result.response,
    timestamp: Date.now(),
  });

  conversation.history =
    conversation.history.slice(-MAX_HISTORY);

  const { clarifications, inventoryRequests } =
    result.routed;

  const hasInventoryIntent = result.detected.intents.some(
    item => item.intent === "CHECK_INVENTORY"
  );

  if (hasInventoryIntent) {
    conversation.pendingClarifications = clarifications;
    conversation.inventoryRequests = inventoryRequests;
  }

  conversation.lastResponse = result.response;
  conversation.updatedAt = Date.now();

  return conversation;
}

export function formatConversationHistory(conversation) {
  if (!conversation.history.length) {
    return "";
  }

  return conversation.history
    .map(entry => {
      return [
        `Customer: ${entry.customer}`,
        `Cookie: ${entry.assistant ?? ""}`,
      ].join("\n");
    })
    .join("\n\n");
}