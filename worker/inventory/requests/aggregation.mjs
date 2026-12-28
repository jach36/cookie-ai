import { getPricing } from "../../business/pricing.mjs";
import { validateFlavor } from "../../business/validation.mjs";

export function aggregateRequests(
  requests,
  now = Date.now(),
  confirmations = []
) {
  const groups = new Map();
  const conflicts = new Set(confirmations
    .filter(c => c.type === "NEEDS_EXACT_COUNT" && (c.expiresAt ?? Infinity) > now)
    .map(c => c.flavor));

  for (const request of requests) {
    if (
      request.status !== "PENDING" ||
      request.expiresAt <= now
    ) {
      continue;
    }

    for (const item of request.items) {
      const flavor = validateFlavor(item.flavor);

      if (!flavor) {
        throw new Error("Unknown inventory flavor");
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

      if (!groups.has(flavor)) {
        groups.set(flavor, {
          flavor,
          requestedQuantity: null,
          expiresAt: request.expiresAt,
          requestIds: new Set(),
          needsExactCount: conflicts.has(flavor),
        });
      }

      const group = groups.get(flavor);
      if (item.needsExactCount) group.needsExactCount = true;

      if (Number.isInteger(quantity) && quantity > 0) {
        group.requestedQuantity = Math.max(
          group.requestedQuantity ?? 0,
          quantity
        );
      } else {
        group.needsExactCount = true;
      }

      group.expiresAt = Math.min(
        group.expiresAt,
        request.expiresAt
      );

      group.requestIds.add(request.id);
    }
  }

  return Array.from(groups.values())
    .map(group => ({
      ...group,
      requestIds: [...group.requestIds],
    }))
    .sort((a, b) => a.expiresAt - b.expiresAt);
}

export function createDashboardCards(
  requests,
  now = Date.now(),
  confirmations = []
) {
  const groups = aggregateRequests(requests, now, confirmations);

  return groups.map(group => ({
    flavor: group.flavor,
    requestedQuantity: group.requestedQuantity,
    needsExactCount: group.needsExactCount,
    expiresAt: group.expiresAt,
    secondsRemaining: Math.ceil(
      (group.expiresAt - now) / 1000
    ),
  }));
}