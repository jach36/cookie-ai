import { getPricing } from "../business/pricing.mjs";
import { formatPrice } from "./checkout.mjs";

// The shipping catalog's "Regular" variation is a box, not a unit price.
// Build one priced bundle per flavor from the in-store pricing policy.
export function pickupCart(items) {
  if (!items?.length) return null;
  const seen = new Set();
  const lines = [];
  const normalized = [];
  let totalCents = 0;
  for (const item of items) {
    if (!item.flavor || item.needsExactCount || seen.has(item.flavor)) return null;
    const price = getPricing(item);
    if (!price.success || !price.flavor || !Number.isSafeInteger(price.quantity) ||
        (item.quantity != null && price.quantity !== item.quantity)) return null;
    seen.add(item.flavor);
    normalized.push({flavor:price.flavor,quantity:price.quantity});
    const amount = price.price * 100;
    if (!Number.isSafeInteger(amount) || amount <= 0) return null;
    totalCents += amount;
    const name = price.quantity + " " + price.flavor + (/s$/i.test(price.flavor) ? "" : " cookies");
    lines.push({name,quantity:"1",base_price_money:{amount,currency:"USD"}});
  }
  const summary = new Intl.ListFormat("en").format(lines.map(line=>line.name));
  return {items:normalized,lines,totalCents,summary:summary + " for pickup, " + formatPrice(totalCents) + " plus tax"};
}
