import { CATALOG_COALESCE_MS, getCatalog, syncCatalog } from "./catalog.mjs";

// Square signs notificationUrl + rawBody with HMAC-SHA256 and sends the
// base64 result in x-square-hmacsha256-signature. The URL must match the
// subscription exactly, so it is rebuilt from PUBLIC_BASE_URL, not the
// incoming request.
export async function verifySquareSignature({ signatureKey, notificationUrl, rawBody, signature }) {
  if (!signatureKey || !signature) return false;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(signatureKey),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign(
    "HMAC", key, new TextEncoder().encode(notificationUrl + rawBody));
  const expected = btoa(String.fromCharCode(...new Uint8Array(mac)));
  return constantTimeEqual(expected, signature);
}

export function constantTimeEqual(a, b) {
  const left = String(a ?? "");
  const right = String(b ?? "");
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) {
    diff |= (left.charCodeAt(i) || 0) ^ (right.charCodeAt(i) || 0);
  }
  return diff === 0;
}

export async function handleSquareWebhook(request, env, db, ctx, deps = {}) {
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }
  if (!env?.SQUARE_WEBHOOK_SIGNATURE_KEY) {
    return new Response("Square webhook not configured", { status: 503 });
  }
  const rawBody = await request.text();
  const notificationUrl =
    String(env.PUBLIC_BASE_URL ?? "").replace(/\/$/, "") + "/webhooks/square";
  const valid = await verifySquareSignature({
    signatureKey: env.SQUARE_WEBHOOK_SIGNATURE_KEY,
    notificationUrl,
    rawBody,
    signature: request.headers.get("x-square-hmacsha256-signature"),
  });
  if (!valid) return new Response("Forbidden", { status: 403 });

  let event;
  try { event = JSON.parse(rawBody); } catch {
    return new Response("Bad request", { status: 400 });
  }

  // Dedupe replays/retries by event_id before doing any work.
  if (event.event_id && db) {
    try {
      const inserted = await db.prepare(
        "INSERT OR IGNORE INTO square_webhook_events (event_id, received_at) VALUES (?, ?)")
        .bind(event.event_id, deps.now ?? Date.now())
        .run();
      if (inserted?.meta?.changes === 0) {
        return new Response("ok", { status: 200 });
      }
    } catch {
      // Dedupe storage unavailable (pre-migration): still process the event.
    }
  }

  if (event.type === "catalog.version.updated") {
    const sync = deps.syncCatalog ?? syncCatalog;
    const work = (async () => {
      // Coalesce bursts: Square fires one event per edit.
      const existing = await getCatalog(db);
      const now = deps.now ?? Date.now();
      if (existing?.syncedAt && now - existing.syncedAt < CATALOG_COALESCE_MS) return;
      await sync(env, db, "webhook", deps);
    })().catch((error) => console.error("Square catalog sync failed", error));
    if (ctx?.waitUntil) ctx.waitUntil(work); else await work;
  }
  return new Response("ok", { status: 200 });
}
