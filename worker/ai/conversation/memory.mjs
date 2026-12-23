export function createConversation() {
  return {
    history: [],
    pendingClarifications: [],
    inventoryRequests: [],
    lastResponse: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

export function updateConversation(conversation, result) {
  conversation.history.push({
    customer: result.message,
    assistant: result.response,
    timestamp: Date.now(),
  });

  if (
    result.routed.clarifications.length > 0 ||
    result.routed.inventoryRequests.length > 0
  ) {
    conversation.pendingClarifications =
      result.routed.clarifications;

    conversation.inventoryRequests =
      result.routed.inventoryRequests;
  }

  conversation.lastResponse = result.response;
  conversation.updatedAt = Date.now();

  return conversation;
}