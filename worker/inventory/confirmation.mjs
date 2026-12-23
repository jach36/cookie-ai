export const CONFIRMATION_TYPES = Object.freeze({
  EXACT: "EXACT",
  CONFIRMED: "CONFIRMED",
  REJECTED: "REJECTED",
  GREATER_THAN: "GREATER_THAN",
  LESS_THAN: "LESS_THAN",
  SOLD_OUT: "SOLD_OUT",
});

export function createConfirmation({
  flavor,
  requestedQuantity,
  type,
  quantity = null,
  now = Date.now(),
}) {
  if (!Number.isInteger(requestedQuantity) ||
      requestedQuantity < 1) {
    throw new Error("Invalid requested quantity");
  }

  const confirmation = {
    flavor,
    requestedQuantity,
    type,
    exactQuantity: null,
    minimumQuantity: null,
    maximumQuantity: null,
    confirmedAt: now,
  };

  switch (type) {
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