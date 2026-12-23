import {
  cacheConfirmation,
  getConfirmation,
} from "./cache.mjs";

import {
  saveConfirmation,
  findConfirmation,
  findAllConfirmations,
} from "./repository.mjs";

import {
  reconcileConfirmation,
} from "./confirmation.mjs";

import {
  checkMultipleAvailability,
} from "./availability.mjs";

export async function confirmInventory(db, input) {
  const now = input.now ?? Date.now();
  const previous = await findConfirmation(db, input.flavor, now);
  const confirmation = reconcileConfirmation(previous, { ...input, now });

  const saved = await saveConfirmation(
    db,
    confirmation
  );

  if (!saved) {
    return {
      success: false,
      reason: "STALE_CONFIRMATION",
    };
  }

  cacheConfirmation(confirmation);

  if (confirmation.type === "NEEDS_EXACT_COUNT") {
    return { success: false, reason: confirmation.type, needsExactCount: true, confirmation };
  }

  return {
    success: true,
    confirmation,
  };
}

export async function getInventoryConfirmation(
  db,
  flavor,
  now = Date.now()
) {
  const confirmation = await findConfirmation(
    db,
    flavor,
    now
  );

  if (!confirmation) {
    return null;
  }

  cacheConfirmation(confirmation);

  return confirmation;
}

export async function getActiveInventory(
  db,
  now = Date.now()
) {
  return findAllConfirmations(db, now);
}

export function getLocalInventory(
  flavor,
  now = Date.now()
) {
  return getConfirmation(flavor, now);
}

export async function evaluateInventory(
  db,
  requests,
  now = Date.now()
) {
  if (!db) {
    return checkMultipleAvailability(requests, now);
  }

  const confirmations = await getActiveInventory(db, now);

  const inventory = new Map(
    confirmations.map(item => [item.flavor, item])
  );

  return checkMultipleAvailability(
    requests,
    now,
    flavor => inventory.get(flavor) ?? null
  );
}