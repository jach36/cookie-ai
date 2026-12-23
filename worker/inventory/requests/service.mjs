import { confirmInventory } from "../service.mjs";
import { resolveRequests } from "./resolution.mjs";
import { validateFlavor } from "../../business/validation.mjs";

// Carry nextCard.checkId through follow-ups, even when the largest caller leaves.
export async function answerInventoryCard(db, requests, input) {
  const now = input.now ?? Date.now();
  const flavor = validateFlavor(input.flavor);
  if (!flavor) throw new Error("Unknown inventory flavor");
  const checkId = input.checkId ?? crypto.randomUUID();
  const active = requests.filter(request =>
    request.status === "PENDING" && request.expiresAt > now &&
    request.items.some(item => validateFlavor(item.flavor) === flavor)
  );
  if (!active.length) return { success: false, reason: "NO_PENDING_REQUESTS" };

  const outcome = await confirmInventory(db, { ...input, flavor, checkId, now });
  if (!outcome.confirmation) return outcome;

  const resolutions = resolveRequests(active, outcome.confirmation, now);
  const waiting = resolutions.filter(r => r.status === "NEEDS_CLARIFICATION");
  const quantities = waiting.map(r => r.requestedQuantity).filter(q => q > 0);
  const waitingIds = new Set(waiting.map(r => r.requestId));
  const nextCard = waiting.length ? {
    flavor,
    checkId,
    requestedQuantity: quantities.length ? Math.max(...quantities) : null,
    needsExactCount: Boolean(outcome.needsExactCount) || quantities.length !== waiting.length,
    expiresAt: Math.min(...active.filter(r => waitingIds.has(r.id)).map(r => r.expiresAt)),
  } : null;

  return { ...outcome, resolutions, nextCard };
}
