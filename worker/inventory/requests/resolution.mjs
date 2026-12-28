import { validateFlavor } from "../../business/validation.mjs";
import { getPricing } from "../../business/pricing.mjs";

export function resolveQuantity(
  requestedQuantity,
  confirmation
) {
  const {
    exactQuantity,
    minimumQuantity,
    maximumQuantity,
  } = confirmation;

  if (exactQuantity === 0) {
    return "SOLD_OUT";
  }

  if (
    !Number.isInteger(requestedQuantity) ||
    requestedQuantity < 1
  ) {
    return "NEEDS_CLARIFICATION";
  }

  if (
    minimumQuantity != null &&
    minimumQuantity >= requestedQuantity
  ) {
    return "SUFFICIENT";
  }

  if (
    maximumQuantity != null &&
    maximumQuantity < requestedQuantity
  ) {
    return "INSUFFICIENT";
  }

  return "NEEDS_CLARIFICATION";
}

export function resolveRequests(
  requests,
  confirmation,
  now = Date.now()
) {
  const resolutions = [];

  const confirmedFlavor = validateFlavor(
    confirmation.flavor
  );

  if (!confirmedFlavor) {
    throw new Error("Unknown confirmation flavor");
  }

  for (const request of requests) {
    if (
      request.status !== "PENDING" ||
      request.expiresAt <= now
    ) {
      continue;
    }

    for (const item of request.items) {
      const flavor = validateFlavor(item.flavor);

      if (flavor !== confirmedFlavor) {
        continue;
      }

      let quantity = item.quantity;

      if (item.dollarAmount != null) {
        const pricing = getPricing({
          flavor,
          dollarAmount: item.dollarAmount,
        });

        quantity = pricing.success
          ? pricing.quantity
          : null;
      }

      const status = resolveQuantity(
        quantity,
        confirmation
      );

      resolutions.push({
        requestId: request.id,
        flavor,
        requestedQuantity: quantity,
        status,
        confirmation,
      });
    }
  }

  return resolutions;
}