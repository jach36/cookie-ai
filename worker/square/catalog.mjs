// Square catalog snapshot: fetch on a schedule / webhook, cache in D1,
// and answer price questions deterministically from the cache. Calls
// never wait on Square and never spend model tokens on catalog facts.

export const SQUARE_API_BASE = "https://connect.squareup.com";
export const SQUARE_VERSION = "2025-02-20";
export const CATALOG_COALESCE_MS = 60_000;

function presentAtLocation(object, locationId) {
  if (!locationId) return true;
  if (object.absent_at_location_ids?.includes(locationId)) return false;
  if (object.present_at_all_locations) return true;
  if (Array.isArray(object.present_at_location_ids)) {
    return object.present_at_location_ids.includes(locationId);
  }
  // No location controls set: Square treats the object as present.
  return true;
}

function normalizeVariation(object, locationId) {
  const data = object.item_variation_data ?? {};
  const money = data.price_money ?? null;
  return {
    id: object.id,
    name: data.name ?? null,
    sku: data.sku ?? null,
    priceCents: Number.isFinite(money?.amount) ? money.amount : null,
    currency: money?.currency ?? null,
    pricingType: data.pricing_type ?? null,
    presentAtLocation: presentAtLocation(object, locationId),
  };
}

export function normalizeCatalog(objects, locationId = null) {
  const categories = new Map();
  for (const object of objects ?? []) {
    if (object?.type === "CATEGORY") {
      categories.set(object.id, object.category_data?.name ?? null);
    }
  }

  const items = [];
  for (const object of objects ?? []) {
    if (object?.type !== "ITEM" || object.is_deleted) continue;
    const data = object.item_data ?? {};
    const categoryIds = [
      ...(data.categories?.map((c) => c.id) ?? []),
      ...(data.category_id ? [data.category_id] : []),
      ...(data.reporting_category?.id ? [data.reporting_category.id] : []),
    ];
    items.push({
      id: object.id,
      name: data.name ?? null,
      description: data.description_plaintext ?? data.description ?? null,
      variations: (data.variations ?? [])
        .filter((v) => !v.is_deleted)
        .map((v) => normalizeVariation(v, locationId)),
      presentAtLocation: presentAtLocation(object, locationId),
      ecomVisibility: data.ecom_visibility ?? null,
      ecomAvailable: data.ecom_available ?? null,
      categories: [...new Set(categoryIds.map((id) => categories.get(id)).filter(Boolean))],
      updatedAt: object.updated_at ?? null,
      version: object.version ?? null,
    });
  }
  return items;
}

export function validateCatalogItems(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error("Square catalog sync returned no items; keeping previous snapshot");
  }
  const priced = items.filter((item) =>
    item.variations?.some((v) => Number.isFinite(v.priceCents)));
  if (priced.length < Math.ceil(items.length / 2)) {
    throw new Error(
      `Square catalog sync looks broken: only ${priced.length}/${items.length} items have priced variations; keeping previous snapshot`);
  }
  return items;
}

export async function fetchSquareCatalog(env, deps = {}) {
  const fetchImpl = deps.fetch ?? fetch;
  if (!env?.SQUARE_ACCESS_TOKEN) throw new Error("SQUARE_ACCESS_TOKEN is not set");
  const objects = [];
  let cursor = null;
  do {
    const url = new URL("/v2/catalog/list", SQUARE_API_BASE);
    url.searchParams.set("types", "ITEM,CATEGORY");
    if (cursor) url.searchParams.set("cursor", cursor);
    const response = await fetchImpl(url, {
      headers: {
        Authorization: `Bearer ${env.SQUARE_ACCESS_TOKEN}`,
        "Square-Version": SQUARE_VERSION,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      throw new Error(`Square catalog list failed: HTTP ${response.status}`);
    }
    const body = await response.json();
    objects.push(...(body.objects ?? []));
    cursor = body.cursor ?? null;
  } while (cursor);
  return objects;
}

export async function syncCatalog(env, db, source = "manual", deps = {}) {
  if (!db) throw new Error("Catalog sync needs the D1 database binding");
  const now = deps.now ?? Date.now();
  const objects = await fetchSquareCatalog(env, deps);
  const items = validateCatalogItems(
    normalizeCatalog(objects, env.SQUARE_LOCATION_ID ?? null));
  const snapshot = {
    version: 1,
    syncedAt: now,
    source,
    locationId: env.SQUARE_LOCATION_ID ?? null,
    items,
  };
  await db.prepare(
    `INSERT INTO catalog_snapshot (id, json, item_count, synced_at, source)
     VALUES (1, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET json=excluded.json,
       item_count=excluded.item_count, synced_at=excluded.synced_at,
       source=excluded.source`)
    .bind(JSON.stringify(snapshot), items.length, now, source)
    .run();
  return snapshot;
}

export async function getCatalog(db) {
  if (!db) return null;
  try {
    const row = await db.prepare(
      "SELECT json, item_count, synced_at, source FROM catalog_snapshot WHERE id=1")
      .first();
    if (!row?.json) return null;
    const snapshot = JSON.parse(row.json);
    if (!Array.isArray(snapshot.items)) return null;
    return { ...snapshot, syncedAt: row.synced_at ?? snapshot.syncedAt,
      source: row.source ?? snapshot.source };
  } catch {
    // Table may not exist yet before the migration runs; treat as no catalog.
    return null;
  }
}

const STOP_WORDS = new Set([
  "the", "a", "an", "of", "for", "how", "much", "is", "are", "do", "does",
  "you", "your", "i", "me", "please", "price", "cost", "what", "whats",
]);

export function normalizeWords(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w));
}

export function findCatalogItems(snapshot, query, limit = 3) {
  const items = snapshot?.items ?? [];
  const queryWords = normalizeWords(query).filter((w) => !STOP_WORDS.has(w));
  if (!queryWords.length) return [];
  const queryPhrase = queryWords.join(" ");
  const scored = [];
  for (const item of items) {
    if (!item.name) continue;
    const nameWords = normalizeWords(item.name);
    const namePhrase = nameWords.join(" ");
    let score = 0;
    if (queryPhrase.includes(namePhrase)) score += 100 + nameWords.length;
    const overlap = nameWords.filter((w) => queryWords.includes(w)).length;
    if (overlap) score += overlap * 10;
    // Require most of the item's distinctive words to appear, so a generic
    // "cookies" question does not match every cookie item.
    const distinctive = nameWords.filter((w) => !["cookie", "cookies"].includes(w));
    const distinctiveHit = distinctive.filter((w) => queryWords.includes(w)).length;
    if (distinctive.length && distinctiveHit < Math.ceil(distinctive.length / 2)) continue;
    if (score > 0) scored.push({ item, score });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit).map((s) => s.item);
}

function spokenPrice(cents, currency = "USD") {
  if (!Number.isFinite(cents)) return null;
  const dollars = cents / 100;
  const amount = Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
  return currency && currency !== "USD" ? `${amount} ${currency}` : amount;
}

// Speak catalog prices as a sentence, not a label list:
// "The party platter's $35 for 60 cookies, or $65 for 120."
// Brevity: a caller who named a size gets only that size's price, and
// an item with many options gets its starting price plus a pointer to
// the website instead of every possibility read aloud.
export function formatCatalogAnswer(item, { message = "" } = {}) {
  if (!item?.name) return null;
  const allPriced = (item.variations ?? []).filter((v) => Number.isFinite(v.priceCents));
  if (!allPriced.length) return null;

  const askedNumbers = new Set(
    (String(message).match(/\d+/g) ?? []).map(Number));
  const specific = askedNumbers.size
    ? allPriced.filter((v) => {
        const labelNumbers = (v.name ?? "").match(/\d+/g)?.map(Number) ?? [];
        return labelNumbers.some((n) => askedNumbers.has(n));
      })
    : [];
  const priced = specific.length ? specific : allPriced;

  // Spoken subject: sentence case does not matter to a caller, and
  // "The party platter's" reads better than title case.
  const subject = /^the\b/i.test(item.name)
    ? "The " + item.name.slice(4).toLowerCase()
    : "The " + item.name.toLowerCase();
  const plural = /s$/i.test(item.name.trim());
  const verb = plural ? "are" : "'s";

  let sharedUnit = null;
  const part = (v) => {
    const price = spokenPrice(v.priceCents, v.currency);
    const label = v.name?.trim();
    if (!label || /^(regular|standard|default)$/i.test(label)) return price;
    // "60 cookies" / "24 pack" read naturally after "for"; a bare
    // descriptor like "Box" or "Large" needs its article. A repeated
    // unit is dropped: "$35 for 60 cookies, or $65 for 120."
    const counted = label.match(/^(\d+)\s+(.+)$/);
    if (counted) {
      const unit = counted[2].toLowerCase();
      if (sharedUnit === unit) return `${price} for ${counted[1]}`;
      sharedUnit ??= unit;
      return `${price} for ${label.toLowerCase()}`;
    }
    if (!label.includes(" ")) return `${price} for the ${label.toLowerCase()}`;
    return `${price} for ${label.charAt(0).toLowerCase() + label.slice(1)}`;
  };

  if (priced.length > 2) {
    const cheapest = [...priced].sort((a, b) => a.priceCents - b.priceCents)[0];
    return `${subject} ${plural ? "start" : "starts"} at ${part(cheapest)}. ` +
      "The other options are on the website.";
  }

  const parts = priced.map(part);
  const listed = parts.length === 1
    ? parts[0]
    : `${parts[0]}, or ${parts[1]}`;
  const answer = `${subject}${verb === "'s" ? verb : " " + verb} ${listed}.`;

  // Catalog prices are the pickup/online list; do not present them as
  // shipped prices when the caller asked about shipping.
  if (/\bship(?:ping|ped)?\b/i.test(message) &&
      !/\bship/i.test(`${item.name} ${(item.categories ?? []).join(" ")}`)) {
    return `For pickup, ${answer.charAt(0).toLowerCase() + answer.slice(1)} ` +
      "Shipping prices are on the website.";
  }
  return answer;
}

const PRICE_QUESTION =
  /\b(how much|price|prices|cost|costs|charge|pricing)\b/i;
const FULFILLMENT_WORDS =
  /\b(pick ?up|ship|shipping|online|order|platter|pack|box|delivery)\b/i;

export function isCatalogPriceQuestion(message) {
  return PRICE_QUESTION.test(String(message ?? ""));
}

// Generic in-store flavors keep the existing counter pricing path; the
// catalog answers when the item is distinctive (platters, brownies, cakes)
// or the caller is clearly asking about pickup/shipping/online ordering.
export function catalogAnswerForMessage(snapshot, message, genericFlavors = []) {
  if (!snapshot || !isCatalogPriceQuestion(message)) return null;
  const matches = findCatalogItems(snapshot, message);
  const [item] = matches;
  const size=/\b(small|medium|large)\b/i;
  if(item && !size.test(message) && size.test(item.name)){
    const base=name=>normalizeWords(name.replace(size,"")).join(" ");
    const sizes=matches.filter(m=>size.test(m.name) && base(m.name)===base(item.name));
    if(sizes.length>1){
      const prices=sizes.map(m=>formatCatalogAnswer(m,{message}));
      if(prices.every(Boolean)) return prices.join(" ");
      return "Which size did you mean?";
    }
  }
  if (!item) return null;
  const generic = new Set(genericFlavors.map((f) => normalizeWords(f).join(" ")));
  const itemKey = normalizeWords(item.name)
    .filter((w) => w !== "cookie")
    .join(" ");
  const isGenericFlavor = generic.has(itemKey);
  if (isGenericFlavor && !FULFILLMENT_WORDS.test(message)) return null;
  return formatCatalogAnswer(item, { message });
}
