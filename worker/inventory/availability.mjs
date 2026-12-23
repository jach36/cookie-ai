import { getInventory } from "./cache.mjs";
import { INVENTORY_POLICY } from "./policies.mjs";
import { getPricing } from "../business/pricing.mjs";

export function checkAvailability(
  request,
  now = Date.now()
) {
  const { flavor, quantity, dollarAmount } = request;

  const cached = getInventory(flavor, now);

  if (!cached) {
    return {
      flavor,
      status: "NEEDS_CONFIRMATION",
      reason: "NO_RECENT_INVENTORY",
    };
  }

  const minutesAgo = Math.floor(
    (now - cached.confirmedAt) / 60000
  );

  const inventory = {
    flavor,
    lastConfirmedQuantity: cached.quantity,
    minutesAgo,
  };

  if (cached.quantity === 0) {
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

  const safeQuantity = Math.floor(
    cached.quantity * (1 - INVENTORY_POLICY.safetyMargin)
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
  now = Date.now()
) {
  const results = requests.map(request =>
    checkAvailability(request, now)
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