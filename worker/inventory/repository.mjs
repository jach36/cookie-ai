import { INVENTORY_POLICY } from "./policies.mjs";

export async function saveConfirmation(db, confirmation) {
  const result = await confirmationStatement(db, confirmation).run();
  return result.meta.changes > 0;
}

export function confirmationStatement(db, confirmation, guard = null) {
  const {
    flavor,
    type,
    requestedQuantity,
    exactQuantity,
    minimumQuantity,
    maximumQuantity,
    confirmedAt,
  } = confirmation;

  const ttl = exactQuantity === 0
    ? INVENTORY_POLICY.soldOutTTL
    : INVENTORY_POLICY.defaultTTL;

  const expiresAt = confirmedAt + ttl;

  return db.prepare(`
    INSERT INTO inventory (
      flavor,
      check_id,
      confirmation_type,
      requested_quantity,
      exact_quantity,
      minimum_quantity,
      maximum_quantity,
      confirmed_at,
      expires_at
    )
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
    WHERE ${guard ? "EXISTS (SELECT 1 FROM inventory_requests WHERE id=? AND json_extract(response,?)=?)" : "1"}

    ON CONFLICT(flavor) DO UPDATE SET
      check_id = excluded.check_id,
      confirmation_type = excluded.confirmation_type,
      requested_quantity = excluded.requested_quantity,
      exact_quantity = excluded.exact_quantity,
      minimum_quantity = excluded.minimum_quantity,
      maximum_quantity = excluded.maximum_quantity,
      confirmed_at = excluded.confirmed_at,
      expires_at = excluded.expires_at

    WHERE excluded.confirmed_at >= inventory.confirmed_at
  `).bind(
    flavor,
    confirmation.checkId ?? null,
    type,
    requestedQuantity,
    exactQuantity,
    minimumQuantity,
    maximumQuantity,
    confirmedAt,
    expiresAt,
    ...(guard ?? [])
  );
}

export async function findConfirmation(
  db,
  flavor,
  now = Date.now()
) {
  return await db.prepare(`
    SELECT
      flavor,
      check_id AS checkId,
      confirmation_type AS type,
      requested_quantity AS requestedQuantity,
      exact_quantity AS exactQuantity,
      minimum_quantity AS minimumQuantity,
      maximum_quantity AS maximumQuantity,
      confirmed_at AS confirmedAt,
      expires_at AS expiresAt
    FROM inventory
    WHERE flavor = ?
      AND expires_at > ?
  `).bind(flavor, now).first();
}

export async function findAllConfirmations(
  db,
  now = Date.now()
) {
  const result = await db.prepare(`
    SELECT
      flavor,
      check_id AS checkId,
      confirmation_type AS type,
      requested_quantity AS requestedQuantity,
      exact_quantity AS exactQuantity,
      minimum_quantity AS minimumQuantity,
      maximum_quantity AS maximumQuantity,
      confirmed_at AS confirmedAt,
      expires_at AS expiresAt
    FROM inventory
    WHERE expires_at > ?
    ORDER BY flavor ASC
  `).bind(now).all();

  return result.results;
}

export async function deleteExpiredConfirmations(
  db,
  now = Date.now()
) {
  const result = await db.prepare(`
    DELETE FROM inventory
    WHERE expires_at <= ?
  `).bind(now).run();

  return result.meta.changes;
}