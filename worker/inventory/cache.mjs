import { INVENTORY_POLICY } from "./policies.mjs";

const inventoryCache = new Map();

export function updateInventory(
  flavor,
  quantity,
  now = Date.now()
) {
  const ttl = quantity === 0
    ? INVENTORY_POLICY.soldOutTTL
    : INVENTORY_POLICY.defaultTTL;

  inventoryCache.set(flavor, {
    flavor,
    quantity,
    confirmedAt: now,
    expiresAt: now + ttl,
  });
}

export function getInventory(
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

export function clearInventory() {
  inventoryCache.clear();
}