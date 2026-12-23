import { MENU, PRICING } from "./menu.mjs";
import { normalizeFlavor } from "../ai/normalize.mjs";

export function validateFlavor(flavor) {
  if (typeof flavor !== "string") return null;

  const normalized = normalizeFlavor(flavor);

  if (typeof normalized !== "string") return null;

  return MENU.find(
    (item) =>
      item.toLowerCase() === normalized.toLowerCase()
  ) ?? null;
}

export function validateQuantity(quantity) {
  return (
    Number.isInteger(quantity) &&
    quantity > 0 &&
    quantity <= 999
  );
}

export function validateDollarAmount(amount) {
  return (
    Number.isFinite(amount) &&
    amount >= PRICING.minimumPrice &&
    amount <= PRICING.maximumPrice &&
    amount % PRICING.priceIncrement === 0
  );
}

export function validateInventoryRequest(item) {
  const flavor = validateFlavor(item.flavor);

  if (!flavor) {
    return {
      valid: false,
      reason: "UNKNOWN_FLAVOR",
    };
  }

  if (
    item.quantity == null &&
    item.dollarAmount == null
  ) {
    return {
      valid: false,
      reason: "MISSING_QUANTITY",
    };
  }

  if (
    item.quantity != null &&
    !validateQuantity(item.quantity)
  ) {
    return {
      valid: false,
      reason: "INVALID_QUANTITY",
    };
  }

  if (
    item.dollarAmount != null &&
    !validateDollarAmount(item.dollarAmount)
  ) {
    return {
      valid: false,
      reason: "INVALID_PACKAGE_PRICE",
    };
  }

  if (
    item.quantity != null &&
    item.dollarAmount != null
  ) {
    return {
      valid: false,
      reason: "CLARIFY_QUANTITY_OR_PRICE",
    };
  }

  return {
    valid: true,
    flavor,
    quantity: item.quantity ?? null,
    dollarAmount: item.dollarAmount ?? null,
  };
}