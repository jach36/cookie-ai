export const CONFIRMATION_TYPES = Object.freeze({
  EXACT: "EXACT",
  CONFIRMED: "CONFIRMED",
  REJECTED: "REJECTED",
  GREATER_THAN: "GREATER_THAN",
  LESS_THAN: "LESS_THAN",
  SOLD_OUT: "SOLD_OUT",
  FRESH_BATCH: "FRESH_BATCH",
});

export function createConfirmation({
  flavor,
  requestedQuantity,
  type,
  quantity = null,
  now = Date.now(),
}) {
  const absolute = ["EXACT", "SOLD_OUT", "FRESH_BATCH"].includes(type);
  if ((!absolute || requestedQuantity != null) &&
      (!Number.isInteger(requestedQuantity) || requestedQuantity < 1)) {
    throw new Error("Invalid requested quantity");
  }

  const confirmation = {
    flavor,
    requestedQuantity: requestedQuantity ?? null,
    type,
    exactQuantity: null,
    minimumQuantity: null,
    maximumQuantity: null,
    confirmedAt: now,
  };

  switch (type) {
    case CONFIRMATION_TYPES.FRESH_BATCH:
      // Quantity, when supplied, is the new total on hand.
      if (quantity == null) break;
      // fall through
    case CONFIRMATION_TYPES.EXACT:
      if (!Number.isInteger(quantity) || quantity < 0) {
        throw new Error("Invalid inventory quantity");
      }

      confirmation.exactQuantity = quantity;
      confirmation.minimumQuantity = quantity;
      confirmation.maximumQuantity = quantity;
      break;

    case CONFIRMATION_TYPES.CONFIRMED:
      confirmation.minimumQuantity = requestedQuantity;
      break;

    case CONFIRMATION_TYPES.REJECTED:
      confirmation.minimumQuantity = 0;
      confirmation.maximumQuantity = requestedQuantity - 1;
      break;

    case CONFIRMATION_TYPES.GREATER_THAN:
      confirmation.minimumQuantity = requestedQuantity + 1;
      break;

    case CONFIRMATION_TYPES.LESS_THAN:
      if (requestedQuantity <= 1) {
        throw new Error("Use SOLD_OUT instead");
      }

      confirmation.minimumQuantity = 1;
      confirmation.maximumQuantity = requestedQuantity - 1;
      break;

    case CONFIRMATION_TYPES.SOLD_OUT:
      confirmation.exactQuantity = 0;
      confirmation.minimumQuantity = 0;
      confirmation.maximumQuantity = 0;
      break;

    default:
      throw new Error("Invalid confirmation type");
  }

  return confirmation;
}
// A check ID identifies a single flavor check shared across waiting calls.
// Unscoped confirmations retain the original standalone update behavior.
export function reconcileConfirmation(previous, input) {
  const next = createConfirmation(input);
  const checkId = input.checkId ?? null;
  if (checkId !== null && (typeof checkId !== "string" || !checkId.trim())) {
    throw new Error("Invalid check ID");
  }
  next.checkId = checkId;
  if (!checkId || !previous || previous.flavor !== next.flavor ||
      previous.checkId !== checkId || previous.expiresAt <= next.confirmedAt ||
      next.exactQuantity !== null || next.type === "FRESH_BATCH") {
    return next;
  }

  const lower = Math.max(previous.minimumQuantity ?? 0, next.minimumQuantity);
  const upper = Math.min(previous.maximumQuantity ?? Infinity, next.maximumQuantity ?? Infinity);
  if (previous.type === "NEEDS_EXACT_COUNT" || lower > upper) {
    // Replace the disputed range so no reader can reuse it as available stock.
    return { ...next, type: "NEEDS_EXACT_COUNT", minimumQuantity: null, maximumQuantity: null };
  }

  return {
    ...next,
    minimumQuantity: lower,
    maximumQuantity: Number.isFinite(upper) ? upper : null,
    exactQuantity: lower === upper ? lower : null,
  };
}
