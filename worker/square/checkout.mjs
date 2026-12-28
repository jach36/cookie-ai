// Specific-order Square checkout links.
//
// A caller who names an item, a quantity, and pickup ("12
// snickerdoodles for pickup") gets a Square Payment Link with that
// exact catalog variation loaded, texted after they say yes. The
// customer pays on Square's hosted checkout; Cookie never takes card
// details and never invents an item or price — everything comes from
// the catalog snapshot.
//
// Limitations, by design:
// - Pickup time: payment-link orders do not inherit Square Online's
//   prep rules, so the fulfillment is ASAP with a prep_time_duration
//   (3h, 24h for platters) and the SMS states the earliest pickup if
//   they pay right away. The customer does not pick a time slot.
// - Shipping: a payment link cannot safely quote this shop's
//   ZIP/weight shipping, so shipping orders fall back to the website
//   shipping link where Square Online calculates it.
// - Taxes: order.pricing_options.auto_apply_taxes applies catalog
//   taxes linked to the variation at this location. Square Online
//   destination-based tax does not apply to API payment links.
import { findCatalogItems, normalizeWords, SQUARE_API_BASE, SQUARE_VERSION }
  from "./catalog.mjs";
import { BUSINESS_HOURS, getEasternTime } from "../business/hours.mjs";

const NUMBER_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
  fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
  nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

export function parseQuantity(text) {
  const lower = ` ${String(text ?? "").toLowerCase()} `;
  const dozen = lower.match(/\b(\d+|one|two|three|four|five|six|a|an)\s+dozen\b/);
  if (dozen) {
    const n = NUMBER_WORDS[dozen[1]] ?? Number(dozen[1]) ?? 1;
    return (Number.isFinite(n) ? n : 1) * 12;
  }
  if (/\bhalf\s+(?:a\s+)?dozen\b/.test(lower)) return 6;
  const digits = lower.match(/\b(\d{1,3})\b/);
  if (digits) return Number(digits[1]);
  // "twenty four" style, then single number words.
  const compound = lower.match(
    /\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[ -](one|two|three|four|five|six|seven|eight|nine)\b/);
  if (compound) return NUMBER_WORDS[compound[1]] + NUMBER_WORDS[compound[2]];
  for (const [word, value] of Object.entries(NUMBER_WORDS)) {
    if (new RegExp(`\\b${word}\\b`).test(lower)) return value;
  }
  return null;
}

export function orderChannel(text) {
  if (/\bpick ?up\b/i.test(text)) return "pickup";
  if (/\bship(?:ping|ped)?\b|\bdeliver(?:y|ed)?\b/i.test(text)) return "shipping";
  return null;
}

// Order intent, not a stock check: "do you have 12 snickerdoodles?"
// stays an inventory question. A bare "12 snickerdoodles for pickup"
// counts because the channel makes it an order.
const ORDER_VERBS =
  /\b(?:i(?:'d| would)?\s+(?:like|want|need)|can i (?:get|order|buy)|could i (?:get|order)|let me (?:get|order)|order|buy|get me|i'll take|i will take)\b/i;
const STOCK_QUESTION =
  /\b(?:do you have|have you got|got any|in stock|available|left|sold out|how many .* left)\b/i;

export function looksLikeOrder(message) {
  const text = String(message ?? "");
  if (STOCK_QUESTION.test(text) && !ORDER_VERBS.test(text)) return false;
  if (ORDER_VERBS.test(text)) return true;
  // Bare item + quantity + channel: "12 snickerdoodles for pickup".
  return parseQuantity(text) != null && orderChannel(text) != null &&
    !/\?\s*$/.test(text.trim());
}

function variationCount(variation) {
  const match = String(variation?.name ?? "").match(/\b(\d{1,3})\b/);
  return match ? Number(match[1]) : null;
}

function pricedVariations(item) {
  return (item?.variations ?? []).filter((v) =>
    Number.isFinite(v.priceCents) && v.presentAtLocation !== false);
}

// Resolve a requested cookie count to catalog variation(s).
// Returns {variation, lineQuantity} | {ambiguous:[...]} | null.
export function resolveVariation(item, quantity) {
  const priced = pricedVariations(item);
  if (!priced.length || !quantity) return null;

  const exact = priced.filter((v) => variationCount(v) === quantity);
  if (exact.length === 1) return { variation: exact[0], lineQuantity: 1 };
  if (exact.length > 1) {
    // Same count, different variations (e.g. pickup vs gift box):
    // only auto-pick when price and name make them interchangeable.
    const prices = new Set(exact.map((v) => v.priceCents));
    if (prices.size === 1) return { variation: exact[0], lineQuantity: 1 };
    return { ambiguous: exact.map((v) => ({ variation: v, lineQuantity: 1 })) };
  }

  // Multiples of a pack size: 24 requested, 12-pack variation -> 2.
  const multiples = priced
    .map((v) => ({ variation: v, count: variationCount(v) }))
    .filter(({ count }) => count && count > 1 && quantity % count === 0)
    .map(({ variation, count }) => ({ variation, lineQuantity: quantity / count }));
  if (multiples.length === 1) return multiples[0];
  if (multiples.length > 1) {
    const totals = new Set(multiples.map((m) => m.variation.priceCents * m.lineQuantity));
    if (totals.size === 1) {
      return multiples.sort((a, b) => a.lineQuantity - b.lineQuantity)[0];
    }
    return { ambiguous: multiples };
  }

  // Only explicitly single-cookie variations: quantity is
  // the line quantity. Only when it is the item's only priced
  // variation, so a pack price is never multiplied by mistake.
  if (priced.length === 1 && /^(each|single|single cookie|per cookie)$/i.test(priced[0].name ?? "")) {
    return { variation: priced[0], lineQuantity: quantity };
  }
  return null;
}

export function formatPrice(cents, currency = "USD") {
  const dollars = cents / 100;
  const amount = Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
  return currency && currency !== "USD" ? `${amount} ${currency}` : amount;
}

function itemLabel(item, quantity) {
  const name = item.name.trim();
  // "12 Snickerdoodles" reads right; "12 Party Platter" does not, but
  // platter quantity is the cookie count, so name it as the pack.
  if (/platter/i.test(name)) return `a ${quantity}-cookie ${name.toLowerCase()}`;
  return `${quantity} ${name}`;
}

// Parse a specific order against the snapshot. Result kinds:
// ready {item, variation, lineQuantity, quantity, channel, totalCents,
//        summary} | ambiguous {item, quantity, channel, options} |
// need-channel {item, quantity} | need-quantity {item, channel} |
// shipping {item, quantity} | no-match
export function parseOrderRequest(snapshot, message) {
  const text = String(message ?? "");
  const channel = orderChannel(text);
  const quantity = parseQuantity(text);
  const items = findCatalogItems(snapshot, text, 3)
    .filter((item) => item.presentAtLocation !== false && pricedVariations(item).length);
  if (!items.length) return { kind: "no-match", channel, quantity };

  // Prefer an exact name-phrase match over a longer sibling flavor
  // ("snickerdoodles" vs "snickerdoodles with pecan").
  const words = normalizeWords(text);
  const exact = items.filter((item) => {
    const nameWords = normalizeWords(item.name).filter((w) => w !== "cookie");
    return nameWords.every((w) => words.includes(w));
  });
  const item = (exact.length ? exact : items)
    .sort((a, b) => a.name.length - b.name.length)[0];

  if (channel === "shipping") return { kind: "shipping", item, quantity };
  if (!quantity) return { kind: "need-quantity", item, channel };
  if (!channel) return { kind: "need-channel", item, quantity };

  const resolved = resolveVariation(item, quantity);
  if (!resolved) return { kind: "no-match", item, channel, quantity };
  if (resolved.ambiguous) {
    return { kind: "ambiguous", item, quantity, channel, options: resolved.ambiguous };
  }
  return makeReadyOrder(item, quantity, channel, resolved);
}

export function makeReadyOrder(item, quantity, channel, resolved) {
  const totalCents = resolved.variation.priceCents * resolved.lineQuantity;
  return {
    kind: "ready", item, quantity, channel,
    variation: resolved.variation, lineQuantity: resolved.lineQuantity,
    totalCents,
    summary: `${itemLabel(item, quantity)} for pickup, ` +
      formatPrice(totalCents, resolved.variation.currency),
  };
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday",
  "Thursday", "Friday", "Saturday"];

// Earliest pickup if the customer pays now: 3 business hours for
// regular orders (counted only while open), 24 hours' notice for
// platters (then snapped into open hours). Returns a spoken label
// like "today after 5 PM" / "tomorrow after 1 PM".
export function earliestPickup(now = new Date(), { platter = false } = {}) {
  const eastern = getEasternTime(now);
  let date = new Date(`${eastern.date}T00:00:00Z`);
  const startMinutes = eastern.hour * 60 + eastern.minute;
  let minutes = startMinutes;

  const hoursFor = (d) => BUSINESS_HOURS[WEEKDAYS[d.getUTCDay()]];
  const advanceDay = () => {
    date = new Date(date.getTime() + 86_400_000);
    minutes = hoursFor(date).open * 60;
  };

  if (platter) {
    date = new Date(date.getTime() + 86_400_000);
    const hours = hoursFor(date);
    minutes = Math.min(Math.max(minutes, hours.open * 60), hours.close * 60);
    if (minutes >= hours.close * 60) advanceDay();
  } else {
    let remaining = 180;
    for (let guard = 0; guard < 14 && remaining > 0; guard++) {
      const hours = hoursFor(date);
      if (minutes < hours.open * 60) minutes = hours.open * 60;
      const available = hours.close * 60 - minutes;
      if (available > remaining) {
        minutes += remaining;
        remaining = 0;
      } else {
        remaining -= Math.max(available, 0);
        advanceDay();
      }
    }
  }

  const today = new Date(`${eastern.date}T00:00:00Z`);
  const dayOffset = Math.round((date - today) / 86_400_000);
  const dayLabel = dayOffset === 0 ? "today"
    : dayOffset === 1 ? "tomorrow" : WEEKDAYS[date.getUTCDay()];
  const hour24 = Math.floor(minutes / 60);
  const minute = minutes % 60;
  const hour12 = hour24 % 12 || 12;
  const suffix = hour24 >= 12 ? "PM" : "AM";
  const time = minute ? `${hour12}:${String(minute).padStart(2, "0")} ${suffix}`
    : `${hour12} ${suffix}`;
  return { label: `${dayLabel} after ${time}`, dayOffset, minutes, startMinutes };
}

export function isPlatter(item) {
  return /platter/i.test(item?.name ?? "");
}

// Create the Square Payment Link. Throws on any failure so the caller
// can fall back to the website link; never returns an unverified URL.
export async function createPaymentLink(env, offer, deps = {}) {
  const fetchImpl = deps.fetch ?? fetch;
  if (!env?.SQUARE_ACCESS_TOKEN || !env?.SQUARE_LOCATION_ID) {
    throw new Error("Square checkout is not configured");
  }
  const platter = isPlatter(offer.item);
  const custom = Boolean(offer.lines);
  const pickupToken = custom && env.SQUARE_PICKUP_ACCESS_TOKEN;
  const pickupLocation = custom && env.SQUARE_PICKUP_LOCATION_ID;
  if (Boolean(pickupToken) !== Boolean(pickupLocation)) throw new Error("Incomplete pickup credentials");
  if (custom && (!Number.isInteger(offer.prepMinutes) || offer.prepMinutes < 180)) {
    throw new Error("Invalid pickup preparation time");
  }
  const response = await fetchImpl(
    new URL("/v2/online-checkout/payment-links", SQUARE_API_BASE), {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(6000),
      headers: {
        Authorization: `Bearer ${pickupToken || env.SQUARE_ACCESS_TOKEN}`,
        "Square-Version": SQUARE_VERSION,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        idempotency_key: offer.idempotencyKey,
        order: {
          location_id: pickupLocation || env.SQUARE_LOCATION_ID,
          line_items: offer.lines ?? [{
            catalog_object_id: offer.variation.id,
            quantity: String(offer.lineQuantity),
          }],
          ...(custom ? {
            taxes: [{uid:"sales-tax", name:"Sales tax", type:"ADDITIVE", scope:"ORDER", percentage:"6"}],
          } : {pricing_options: {auto_apply_taxes:true}}),
          fulfillments: [{
            type: "PICKUP",
            state: "PROPOSED",
            pickup_details: {
              schedule_type: "ASAP",
              prep_time_duration: custom ? `PT${offer.prepMinutes}M` : platter ? "PT24H" : "PT3H",
              recipient: { phone_number: offer.phone },
              note: platter
                ? "Party platter: allow 24 hours. Confirm pickup time with customer."
                : "Allow three business hours. Confirm pickup time with customer.",
            },
          }],
        },
        checkout_options: { ask_for_shipping_address: false },
        pre_populated_data: { buyer_phone_number: offer.phone },
      }),
    });
  if (!response.ok) {
    throw new Error(`Square payment link failed: HTTP ${response.status}`);
  }
  const body = await response.json();
  const url = new URL(body?.payment_link?.url);
  if (url.protocol !== "https:" ||
      !["square.link", "checkout.square.site", "squareup.com"].includes(url.hostname)) {
    throw new Error("Square returned an unexpected checkout URL");
  }
  return url.href;
}
