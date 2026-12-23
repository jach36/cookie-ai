import { validatedIntent } from "../intent/schema.mjs";
import { validateFlavor } from "../../business/validation.mjs";


const counts = {
  seven: 7,
  fourteen: 14,
  "a couple": 5,
  "just a couple": 5,
};

function resolveFlavor(message, clarification) {
  const text = message
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, "")
    .trim();

  const flavor = validateFlavor(text);

  if (!flavor) {
    return null;
  }

  return {
    intent: "CHECK_INVENTORY",
    flavor,
    quantity: clarification.quantity ?? null,
    dollarAmount: clarification.dollarAmount ?? null,
    day: null,
  };
}

export function resolveContext(message, conversation) {
  const pending = conversation.pendingClarifications;

  if (!pending.length) {
    return null;
  }

  if (
    pending.length === 1 &&
    pending[0].type === "ASK_FLAVOR"
  ) {
    const resolved = resolveFlavor(
      message,
      pending[0]
    );

    if (!resolved) {
      return null;
    }

    return validatedIntent.parse({
      intents: [
        ...conversation.inventoryRequests.map(item => ({
          ...item,
          intent: "CHECK_INVENTORY",
        })),
        resolved,
      ],
    });
  }

  if (pending.some(q => q.type !== "ASK_QUANTITY")) {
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