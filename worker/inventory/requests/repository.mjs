import { getPricing } from "../../business/pricing.mjs";
import { INVENTORY_POLICY } from "../policies.mjs";
import { validateFlavor, validateQuantity } from "../../business/validation.mjs";

const columns = "id,call_id AS callId,status,items,response,created_at AS createdAt,expires_at AS expiresAt,responded_at AS respondedAt";
function decode(row) {
  return row ? { ...row, items: JSON.parse(row.items), response: JSON.parse(row.response || "{}") } : null;
}

export async function enqueueRequest(db, { id = crypto.randomUUID(), callId, items, now = Date.now(),
  expiresAt = now + INVENTORY_POLICY.requestTimeout }) {
  const unique = new Set();
  const normalized = items.map(item => {
    const flavor = validateFlavor(item.flavor);
    const quantity = item.dollarAmount == null
      ? item.quantity
      : getPricing({ flavor, dollarAmount: item.dollarAmount }).quantity;
    if (!flavor || unique.has(flavor) || !validateQuantity(quantity)) {
      throw new Error("Expected one positive cookie count per flavor");
    }
    unique.add(flavor);
    return { flavor, quantity, ...(item.needsExactCount ? { needsExactCount: true } : {}) };
  });
  if (!callId || !normalized.length || expiresAt <= now) throw new Error("Invalid inventory request");
  await db.prepare(`INSERT INTO inventory_requests
    (id,call_id,status,items,created_at,expires_at) VALUES (?,?,'PENDING',?,?,?)`)
    .bind(id, callId, JSON.stringify(normalized), now, expiresAt).run();
  return id;
}

export async function findRequest(db, id, now = Date.now()) {
  const row = decode(await db.prepare(`SELECT ${columns} FROM inventory_requests WHERE id=?`).bind(id).first());
  if (row?.status === "PENDING" && row.expiresAt <= now) row.status = "EXPIRED";
  return row;
}

export async function pendingRequests(db, now = Date.now()) {
  const rows = await db.prepare(`SELECT ${columns} FROM inventory_requests
    WHERE status='PENDING' AND expires_at>? ORDER BY created_at,id`).bind(now).all();
  return rows.results.map(decode).map(row => ({
    ...row, items: row.items.filter(item => {
      const answer = row.response[item.flavor];
      return !answer || answer.status === "NEEDS_CLARIFICATION";
    }),
  }));
}

export async function cancelRequest(db, id, now = Date.now()) {
  return db.prepare("UPDATE inventory_requests SET status='CANCELLED' WHERE id=? AND status='PENDING' AND expires_at>?")
    .bind(id, now).run();
}

export async function expireRequests(db, now = Date.now()) {
  await db.prepare("UPDATE inventory_requests SET status='EXPIRED' WHERE status='PENDING' AND expires_at<=?").bind(now).run();
  await db.prepare("DELETE FROM inventory_requests WHERE expires_at<?").bind(now - 86400000).run();
}
