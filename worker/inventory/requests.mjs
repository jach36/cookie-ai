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
    expiresAt: now + 60000,
  };
}