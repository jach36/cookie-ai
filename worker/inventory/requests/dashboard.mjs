import { pendingRequests } from "./repository.mjs";
import { createDashboardCards } from "./aggregation.mjs";
import { resolveRequests } from "./resolution.mjs";
import { reconcileConfirmation, CONFIRMATION_TYPES } from "../confirmation.mjs";
import { confirmationStatement, findConfirmation } from "../repository.mjs";
import { cacheConfirmation } from "../cache.mjs";
import { INVENTORY_POLICY } from "../policies.mjs";

async function snapshot(db, now) {
  const rows = await pendingRequests(db, now);
  const cards = await Promise.all(createDashboardCards(rows, now).map(async card => {
    const active = rows.filter(row => row.items.some(i => i.flavor === card.flavor));
    const prior = active.map(r => r.response[card.flavor]).find(Boolean);
    const state = active.map(r => [r.id, r.response[card.flavor]?.revision]);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([card.flavor, state])));
    const version = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,"0")).join("");
    return { ...card, version, increment: INVENTORY_POLICY.quantityIncrement,
      needsExactCount: card.needsExactCount || prior?.confirmation.type === "NEEDS_EXACT_COUNT" };
  }));
  return { rows, cards };
}

export async function readCards(db, now = Date.now()) {
  return (await snapshot(db, now)).cards;
}

export async function submitCard(db, input, now = Date.now()) {
  const { rows, cards } = await snapshot(db, now);
  const card = cards.find(c => c.flavor === input?.flavor && c.version === input.version);
  if (!card) return 409;
  const { flavor, requestedQuantity } = card;
  const { type, quantity } = input;
  if (!Object.values(CONFIRMATION_TYPES).includes(type) ||
      (card.needsExactCount && !["EXACT", "SOLD_OUT"].includes(type)) ||
      (type === "LESS_THAN" && requestedQuantity <= 1) ||
      ((type === "EXACT" || (type === "FRESH_BATCH" && quantity != null)) &&
       (!Number.isSafeInteger(quantity) || quantity < 0))) return 400;

  const active = rows.filter(row => row.items.some(i => i.flavor === flavor));
  const previous = active.map(r => r.response[flavor]?.confirmation).find(Boolean);
  const latest = await findConfirmation(db, flavor, now);
  const checkId = previous?.checkId ?? crypto.randomUUID();
  const confirmation = reconcileConfirmation(latest, {
    flavor, type, quantity, requestedQuantity, now, checkId,
  });
  const answers = resolveRequests(active, confirmation, now);
  const revision = crypto.randomUUID();
  const path = '$."' + flavor + '"';
  // D1 executes the batch atomically. Keep other flavors' replies intact.
  const writes = active.map((row, index) => {
    const { status } = answers[index];
    const answer = JSON.stringify({ status, confirmation, revision });
    const done = status !== "NEEDS_CLARIFICATION";
    return db.prepare(`UPDATE inventory_requests SET
      response=json_set(coalesce(response,'{}'),?,json(?)),
      responded_at=CASE WHEN ? THEN ? ELSE NULL END,
      status=CASE WHEN ? AND NOT EXISTS (
        SELECT 1 FROM json_each(items) i WHERE json_extract(i.value,'$.flavor')<>?
        AND coalesce(json_extract(response,'$."' || json_extract(i.value,'$.flavor') || '".status'),'NEEDS_CLARIFICATION')='NEEDS_CLARIFICATION'
      ) THEN 'COMPLETED' ELSE 'PENDING' END
      WHERE id=? AND status='PENDING' AND expires_at>?
      AND json_extract(response,?) IS ?`)
      .bind(path, answer, Number(done), now, Number(done), flavor, row.id, now,
        path + ".revision", row.response[flavor]?.revision ?? null);
  });
  writes.push(confirmationStatement(db, confirmation, [active[0].id, path + ".revision", revision]));
  const results = await db.batch(writes);
  if (!results.at(-1).meta.changes) return 409;
  cacheConfirmation(confirmation);
  return 200;
}
