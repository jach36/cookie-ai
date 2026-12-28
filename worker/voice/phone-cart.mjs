import { MENU, PRICING, SPECIALTY_FLAVORS } from "../business/menu.mjs";

const type = "phone-cart-v1";
const lifetime = 24 * 60 * 60 * 1000;

// Only the opaque key travels in the link. No phone, call ID or transcript is stored here.
export async function savePhoneCart(db, order) {
  const token = crypto.randomUUID();
  const payload = order.items ? {items:order.items, flavors:MENU.filter(f=>!SPECIALTY_FLAVORS.includes(f)),
    packSize:PRICING.cookiesPerIncrement, packCents:PRICING.priceIncrement*100,
    maxPacks:PRICING.maximumPrice/PRICING.priceIncrement} :
    {variation:order.variation.id, quantity:order.lineQuantity, totalCents:order.totalCents};
  await db.prepare("INSERT INTO checks (id,payload,expires,result) VALUES(?,?,?,?)")
    .bind(token,JSON.stringify(payload),Date.now()+lifetime,type).run();
  return "https://iversoncookies.com/order?mode=pickup#cart=" + token;
}

export async function readPhoneCart(request, db) {
  const headers = {"Cache-Control":"private, no-store"};
  const missing = () => new Response("Cart unavailable",{status:404,headers});
  if (request.method!=="POST" || Number(request.headers.get("content-length"))>256) return missing();
  const {token} = (await request.json().catch(()=>null)) ?? {};
  if (typeof token!=="string" || !/^[a-f0-9-]{36}$/.test(token)) return missing();
  const row = await db.prepare("SELECT payload FROM checks WHERE id=? AND result=? AND expires>?")
    .bind(token,type,Date.now()).first();
  return row ? Response.json(JSON.parse(row.payload),{headers}) : missing();
}
