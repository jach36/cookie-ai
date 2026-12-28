import { INVENTORY_POLICY } from "./policies.mjs";

const inventoryCache = new Map();

export function cacheConfirmation(confirmation) {
  const {
    flavor,
    exactQuantity,
    confirmedAt,
  } = confirmation;

  const existing = inventoryCache.get(flavor);

  if (existing && existing.confirmedAt > confirmedAt) {
    return false;
  }

  const ttl = exactQuantity === 0
    ? INVENTORY_POLICY.soldOutTTL
    : INVENTORY_POLICY.defaultTTL;

  inventoryCache.set(flavor, {
    ...confirmation,
    expiresAt: confirmedAt + ttl,
  });

  return true;
}

export function updateInventory(
  flavor,
  quantity,
  now = Date.now()
) {
  if (!Number.isInteger(quantity) || quantity < 0) {
    throw new Error("Invalid inventory quantity");
  }

  return cacheConfirmation({
    flavor,
    type: "EXACT",
    requestedQuantity: null,
    exactQuantity: quantity,
    minimumQuantity: quantity,
    maximumQuantity: quantity,
    confirmedAt: now,
  });
}

export function getConfirmation(
  flavor,
  now = Date.now()
) {
  const item = inventoryCache.get(flavor);

  if (!item) return null;

  if (now >= item.expiresAt) {
    inventoryCache.delete(flavor);
    return null;
  }

  return { ...item };
}

export function getInventory(
  flavor,
  now = Date.now()
) {
  const item = getConfirmation(flavor, now);

  if (!item || item.exactQuantity === null) {
    return null;
  }

  return {
    ...item,
    quantity: item.exactQuantity,
  };
}

export function clearInventory() {
  inventoryCache.clear();
}