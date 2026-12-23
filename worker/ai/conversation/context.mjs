import { validatedIntent } from "../intent/schema.mjs";

const counts = {
  seven: 7,
  fourteen: 14,
  "a couple": 5,
  "just a couple": 5,
};

export function resolveContext(message, conversation) {
  const pending = conversation.pendingClarifications;

  if (
    !pending.length ||
    pending.some(q => q.type !== "ASK_QUANTITY")
  ) {
    return null;
  }

  const text = message.trim().toLowerCase();

  const match = text.match(
    /^([1-9]\d{0,2}|seven|fourteen|(?:just )?a couple)( (?:of )?each)?[.!?]?$/
  );

  if (!match || (pending.length > 1 && !match[2])) {
    return null;
  }

  const quantity = counts[match[1]] ?? Number(match[1]);

  const items = [
    ...conversation.inventoryRequests,

    ...pending.map(({ flavor }) => ({
      flavor,
      quantity,
    })),
  ];

  return validatedIntent.parse({
    intents: items.map(item => ({
      ...item,
      intent: "CHECK_INVENTORY",
    })),
  });
}