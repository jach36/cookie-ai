import { INVENTORY_POLICY } from "../policies.mjs";
export function createInventoryRequest(
  availability,
  now = Date.now()
) {
  if (!availability.requiresEmployee) {
    return null;
  }

  const items = availability.items.filter(
    (_, index) =>
      availability.results[index].status ===
      "NEEDS_CONFIRMATION"
  );

  return {
    id: crypto.randomUUID(),
    status: "PENDING",
    items,
    createdAt: now,
    expiresAt: now + INVENTORY_POLICY.requestTimeout,
  };
}