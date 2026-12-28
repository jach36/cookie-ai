import test from "node:test";
import assert from "node:assert/strict";
import {
  catalogAnswerForMessage, findCatalogItems, formatCatalogAnswer,
  getCatalog, normalizeCatalog, syncCatalog, validateCatalogItems,
} from "../worker/square/catalog.mjs";
import { handleSquareWebhook, verifySquareSignature } from "../worker/square/webhook.mjs";
import { MENU } from "../worker/business/menu.mjs";

const LOCATION = "LOC123";
const objects = [
  { type: "CATEGORY", id: "CAT1", category_data: { name: "Platters" } },
  {
    type: "ITEM", id: "ITEM1", version: 7, updated_at: "2026-12-01T00:00:00Z",
    present_at_all_locations: true,
    item_data: {
      name: "Party Platter", description_plaintext: "For a crowd",
      categories: [{ id: "CAT1" }], ecom_visibility: "VISIBLE",
      variations: [
        { type: "ITEM_VARIATION", id: "VAR60", present_at_all_locations: true,
          item_variation_data: { name: "60 cookies", sku: "PP60",
            price_money: { amount: 3500, currency: "USD" } } },
        { type: "ITEM_VARIATION", id: "VAR120", present_at_all_locations: true,
          item_variation_data: { name: "120 cookies",
            price_money: { amount: 6500, currency: "USD" } } },
      ],
    },
  },
  {
    type: "ITEM", id: "ITEM2", present_at_location_ids: ["OTHER"],
    item_data: {
      name: "Chocolate Chip Cookies",
      variations: [{ type: "ITEM_VARIATION", id: "VARCC",
        item_variation_data: { name: "24 cookies",
          price_money: { amount: 1000, currency: "USD" } } }],
    },
  },
  {
    type: "ITEM", id: "ITEM3", present_at_all_locations: true,
    absent_at_location_ids: [LOCATION],
    item_data: { name: "Brownies", variations: [
      { type: "ITEM_VARIATION", id: "VARB",
        item_variation_data: { name: "Box",
          price_money: { amount: 1800, currency: "USD" } } }] },
  },
];

function fakeDb() {
  const state = { snapshot: null, events: new Set() };
  return {
    state,
    prepare(sql) {
      return {
        bind(...args) { this.args = args; return this; },
        async first() {
          if (sql.includes("catalog_snapshot")) return state.snapshot;
          return null;
        },
        async run() {
          if (sql.includes("INSERT INTO catalog_snapshot")) {
            const [json, item_count, synced_at, source] = this.args;
            state.snapshot = { json, item_count, synced_at, source };
            return { meta: { changes: 1 } };
          }
          if (sql.includes("square_webhook_events")) {
            const [eventId] = this.args;
            if (state.events.has(eventId)) return { meta: { changes: 0 } };
            state.events.add(eventId);
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        },
      };
    },
  };
}

const squareFetch = (pages) => async (url, options) => {
  assert.equal(options.headers.Authorization, "Bearer test-token");
  assert.ok(options.headers["Square-Version"]);
  const cursor = new URL(url).searchParams.get("cursor");
  const page = cursor ? pages[1] : pages[0];
  return { ok: true, status: 200, json: async () => page };
};

test("normalizeCatalog maps items, variations, categories, presence", () => {
  const items = normalizeCatalog(objects, LOCATION);
  assert.equal(items.length, 3);
  const platter = items.find((i) => i.id === "ITEM1");
  assert.deepEqual(platter.categories, ["Platters"]);
  assert.equal(platter.presentAtLocation, true);
  assert.equal(platter.ecomVisibility, "VISIBLE");
  assert.equal(platter.variations[0].priceCents, 3500);
  assert.equal(platter.variations[0].sku, "PP60");
  assert.equal(items.find((i) => i.id === "ITEM2").presentAtLocation, false);
  assert.equal(items.find((i) => i.id === "ITEM3").presentAtLocation, false);
});

test("validateCatalogItems rejects empty and mostly-unpriced catalogs", () => {
  assert.throws(() => validateCatalogItems([]), /no items/);
  assert.throws(() => validateCatalogItems([
    { name: "A", variations: [] }, { name: "B", variations: [] },
    { name: "C", variations: [{ priceCents: 100 }] },
  ]), /looks broken/);
});

test("syncCatalog paginates, stores snapshot; failed sync keeps old", async () => {
  const db = fakeDb();
  const env = { SQUARE_ACCESS_TOKEN: "test-token", SQUARE_LOCATION_ID: LOCATION };
  const fetchImpl = squareFetch([
    { objects: objects.slice(0, 2), cursor: "next" },
    { objects: objects.slice(2) },
  ]);
  const snapshot = await syncCatalog(env, db, "webhook", { fetch: fetchImpl, now: 1000 });
  assert.equal(snapshot.items.length, 3);
  assert.equal((await getCatalog(db)).syncedAt, 1000);

  const emptyFetch = async () => ({ ok: true, status: 200, json: async () => ({ objects: [] }) });
  await assert.rejects(
    syncCatalog(env, db, "webhook", { fetch: emptyFetch, now: 2000 }), /no items/);
  assert.equal((await getCatalog(db)).syncedAt, 1000);
});

test("catalog lookup and spoken answers", () => {
  const snapshot = { items: normalizeCatalog(objects, LOCATION) };
  const [platter] = findCatalogItems(snapshot, "how much is a party platter?");
  assert.equal(platter.name, "Party Platter");
  assert.equal(formatCatalogAnswer(platter),
    "The party platter's $35 for 60 cookies, or $65 for 120.");
  assert.equal(
    catalogAnswerForMessage(snapshot, "How much is the party platter?", MENU),
    "The party platter's $35 for 60 cookies, or $65 for 120.");
  // Generic flavor pricing stays on the in-store path unless pickup/shipping.
  assert.equal(
    catalogAnswerForMessage(snapshot, "How much are chocolate chip cookies?", MENU), null);
  assert.match(
    catalogAnswerForMessage(snapshot, "How much are chocolate chip cookies for pickup?", MENU),
    /\$10/);
  assert.equal(catalogAnswerForMessage(snapshot, "Do you have party platters?", MENU), null);
  assert.equal(catalogAnswerForMessage(null, "How much is the party platter?", MENU), null);
});

async function signedRequest(body, key = "sig-key") {
  const notificationUrl = "https://cookie.example.com/webhooks/square";
  const cryptoKey = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(key),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign(
    "HMAC", cryptoKey, new TextEncoder().encode(notificationUrl + body));
  const signature = btoa(String.fromCharCode(...new Uint8Array(mac)));
  return new Request(notificationUrl, {
    method: "POST", body,
    headers: { "x-square-hmacsha256-signature": signature },
  });
}

test("verifySquareSignature accepts good and rejects bad signatures", async () => {
  const body = JSON.stringify({ type: "catalog.version.updated" });
  const request = await signedRequest(body);
  const signature = request.headers.get("x-square-hmacsha256-signature");
  const base = {
    signatureKey: "sig-key",
    notificationUrl: "https://cookie.example.com/webhooks/square",
    rawBody: body,
  };
  assert.equal(await verifySquareSignature({ ...base, signature }), true);
  assert.equal(await verifySquareSignature({ ...base, signature: "bogus" }), false);
  assert.equal(await verifySquareSignature({ ...base, signature, rawBody: "{}" }), false);
});

test("webhook: 503 unconfigured, 403 bad signature, dedupe, coalesce", async () => {
  const env = { PUBLIC_BASE_URL: "https://cookie.example.com",
    SQUARE_WEBHOOK_SIGNATURE_KEY: "sig-key" };
  const db = fakeDb();
  let syncs = 0;
  const deps = { now: 10_000, syncCatalog: async () => { syncs++; } };
  const body = JSON.stringify(
    { event_id: "evt-1", type: "catalog.version.updated" });

  assert.equal((await handleSquareWebhook(
    await signedRequest(body), { PUBLIC_BASE_URL: env.PUBLIC_BASE_URL }, db, null, deps)
  ).status, 503);

  const bad = new Request("https://cookie.example.com/webhooks/square", {
    method: "POST", body, headers: { "x-square-hmacsha256-signature": "nope" } });
  assert.equal((await handleSquareWebhook(bad, env, db, null, deps)).status, 403);
  assert.equal(syncs, 0);

  assert.equal((await handleSquareWebhook(
    await signedRequest(body), env, db, null, deps)).status, 200);
  assert.equal(syncs, 1);
  // Replay of same event_id is deduped.
  assert.equal((await handleSquareWebhook(
    await signedRequest(body), env, db, null, deps)).status, 200);
  assert.equal(syncs, 1);

  // Fresh event inside the coalesce window is skipped.
  db.state.snapshot = { json: JSON.stringify({ items: [] }),
    item_count: 0, synced_at: 9_500, source: "webhook" };
  const body2 = JSON.stringify(
    { event_id: "evt-2", type: "catalog.version.updated" });
  assert.equal((await handleSquareWebhook(
    await signedRequest(body2), env, db, null, deps)).status, 200);
  assert.equal(syncs, 1);

  // Non-catalog events never sync.
  const body3 = JSON.stringify({ event_id: "evt-3", type: "payment.updated" });
  db.state.snapshot = null;
  assert.equal((await handleSquareWebhook(
    await signedRequest(body3), env, db, null, deps)).status, 200);
  assert.equal(syncs, 1);
});
