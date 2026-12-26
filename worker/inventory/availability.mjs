import { getConfirmation } from "./cache.mjs";
import { INVENTORY_POLICY } from "./policies.mjs";
import { getPricing } from "../business/pricing.mjs";

export function checkAvailability(
  request,
  now = Date.now(),
  lookup = getConfirmation
) {
  const { flavor, quantity, dollarAmount } = request;

  const cached = lookup(flavor, now);

  if (!cached) {
    return {
      flavor,
      status: "NEEDS_CONFIRMATION",
      reason: "NO_RECENT_INVENTORY",
    };
  }

  if (request.needsExactCount && cached.exactQuantity == null) {
    return { flavor, status: "NEEDS_CONFIRMATION", reason: "EXACT_COUNT_REQUIRED" };
  }

  if (cached.minimumQuantity == null) {
    return {
      flavor,
      status: "NEEDS_CONFIRMATION",
      reason: cached.type,
      needsExactCount: cached.type === "NEEDS_EXACT_COUNT",
    };
  }

  const minutesAgo = Math.floor(
    (now - cached.confirmedAt) / 60000
  );

  const inventory = {
    flavor,
    confirmationType: cached.type,
    lastConfirmedQuantity: cached.exactQuantity,
    minimumQuantity: cached.minimumQuantity,
    maximumQuantity: cached.maximumQuantity,
    minutesAgo,
  };

  if (cached.exactQuantity === 0) {
    return {
      ...inventory,
      status: "RECENTLY_SOLD_OUT",
    };
  }

  let requestedQuantity = quantity;

  if (dollarAmount != null) {
    const pricing = getPricing({
      flavor,
      dollarAmount,
    });

    if (!pricing.success) {
      return {
        ...inventory,
        status: "NEEDS_CONFIRMATION",
        reason: "UNCONFIRMED_PRICING",
      };
    }

    requestedQuantity = pricing.quantity;
  }

  if (!Number.isInteger(requestedQuantity) ||
      requestedQuantity < 1) {
    return {
      ...inventory,
      status: "NEEDS_CONFIRMATION",
      reason: "UNKNOWN_REQUESTED_QUANTITY",
    };
  }

  const safeQuantity = Math.floor(
    cached.minimumQuantity *
    (1 - INVENTORY_POLICY.safetyMargin)
  );

  if (requestedQuantity > safeQuantity) {
    return {
      ...inventory,
      status: "NEEDS_CONFIRMATION",
      reason: "LOW_INVENTORY_MARGIN",
    };
  }

  return {
    ...inventory,
    status: "RECENTLY_AVAILABLE",
  };
}

export function checkMultipleAvailability(
  requests,
  now = Date.now(),
  lookup = getConfirmation
) {
  const results = requests.map(request =>
    checkAvailability(request, now, lookup)
  );

  const confirmationRequired = results.filter(
    item => item.status === "NEEDS_CONFIRMATION"
  );

  return {
    results,
    confirmationRequired,
    requiresEmployee: confirmationRequired.length > 0,
  };
}