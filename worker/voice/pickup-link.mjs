import { savePhoneCart } from "./phone-cart.mjs";
import { getPricing } from "../business/pricing.mjs";
import { getBusinessStatus } from "../business/hours.mjs";
import { pickupCart } from "../square/pickup-cart.mjs";
import { createPaymentLink, earliestPickup, isPlatter } from "../square/checkout.mjs";

const phone = /^\+[1-9]\d{7,14}$/;
const yes = /^(?:yes|yeah|yep|sure|please do|send it|text me|yes please|yes send it|yes text me|please send it|connect me)$/i;
const no = /^(?:no|nope|no thanks|no thank you|not now|never mind|cancel)$/i;
const websiteText = "Iverson Cookies: https://iversoncookies.com/ Reply STOP to opt out.";
const websiteQuestion = "Would you like me to text the website link to the number you're calling from?";
const websiteFailure = "I couldn't confirm the text went through. The website is Iverson Cookies dot com.";
const failure = "I couldn't confirm delivery of a link. Nothing's reserved. You can order at Iverson Cookies dot com.";

export function callOptions(env = {}, verified = false, from = "") {
  const demo = env.LOCAL_DEMO === "true";
  const canText = verified && env.ALLOW_UNSIGNED_TRIAL_CALLS !== "true" && phone.test(from) &&
    env.TWILIO_SMS_FROM && env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN;
  const live = canText && env.PICKUP_MODE === "live" &&
    env.SQUARE_ACCESS_TOKEN && env.SQUARE_LOCATION_ID && env.SQUARE_PICKUP_ITEMS;
  const website = env.PICKUP_MODE !== "off" && env.PICKUP_MODE !== "live";
  // Specific-order checkout links need texting + Square; they work in
  // website mode too, using catalog-snapshot variation IDs instead of
  // the hand-configured SQUARE_PICKUP_ITEMS map.
  const cart = Boolean(canText && env.PICKUP_MODE === "cart" && env.DB);
  const checkout = env.PICKUP_MODE === "cart" ? cart : canText && env.PICKUP_MODE !== "off" &&
    Boolean(env.SQUARE_ACCESS_TOKEN && env.SQUARE_LOCATION_ID);
  return { env, from, website, checkout, cart, mode: cart || canText && env.PICKUP_MODE === "website" ? "live" : live ? "live" : demo && env.PICKUP_MODE !== "off" ? "demo" : "off",
    transfer: verified && env.ALLOW_UNSIGNED_TRIAL_CALLS !== "true" && phone.test(env.AGENT_PHONE_NUMBER) ? env.AGENT_PHONE_NUMBER : null };
}

function hasVariation(options, flavor, quantity) {
  try { return Boolean(JSON.parse(options.env.SQUARE_PICKUP_ITEMS)[flavor + ":" + quantity]); }
  catch { return false; }
}

function offerWebsite(conversation, options) {
  conversation.offer = {kind:"website", mode:options.mode, expires:Date.now()+90000};
  return (options.mode === "demo" ? "This is a demo. " : "") + websiteQuestion;
}

// Short link offer for the order flow: one question, and a yes runs
// the existing consent/send path in answerOffer. Returns null when
// this line cannot text, so callers do not promise a text.
export function offerWebsiteLink(conversation, options, channel = "pickup") {
  if (!options?.website || options.mode === "off") return null;
  conversation.offer = {
    kind: "website", mode: options.mode, channel,
    expires: Date.now() + 90000,
  };
  return (options.mode === "demo" ? "This is a demo. " : "") +
    `Want me to text you the ${channel} link?`;
}

const channelLinkText = channel =>
  channel === "menu" ? "Iverson Cookies menu: https://iversoncookies.com/#shop Reply STOP to opt out." : channel === "pickup"
    ? "Iverson Cookies pickup: https://iversoncookies.com/?mode=pickup#shop Reply STOP to opt out."
    : channel === "shipping"
      ? "Iverson Cookies shipping: https://iversoncookies.com/?mode=ship#shop Reply STOP to opt out."
      : websiteText;

// Only offer a reservation when the caller can pay through a real checkout.
function checkoutQuestion(cookies) {
  const purpose = cookies ? "pay and reserve your cookies" : "pay now and reserve your order";
  return `I can text you a checkout link so you can ${purpose}. Want me to send it?`;
}

export function offerCheckoutLink(conversation, options, order, now = new Date()) {
  if (!options?.checkout || options.mode === "off") return null;
  if (options.cart) {
    const question = order.summary + ". I can text you a link to edit your cart, choose a pickup time and pay to reserve your order. Want me to send it?";
    conversation.offer = {kind:"checkout", editable:true, mode:options.mode, order, question, expires:Date.now()+180000};
    return question;
  }
  const ready = earliestPickup(now, { platter: isPlatter(order.item) });
  if (order.lines) {
    const question = order.summary + ". Earliest pickup is " + ready.label + " if you pay now. " + checkoutQuestion(true);
    conversation.offer = {kind:"checkout",mode:options.mode,order,question,
      prepMinutes:ready.dayOffset * 1440 + ready.minutes - ready.startMinutes,
      readyLabel:ready.label,idempotencyKey:crypto.randomUUID(),expires:Date.now()+180000};
    return question;
  }
  const session = conversation.callId ?? conversation.createdAt ?? "session";
  conversation.offer = {
    kind: "checkout", mode: options.mode, order,
    readyLabel: earliestPickup(now, { platter: isPlatter(order.item) }).label,
    // One link per session + cart: a repeated yes (or a Square retry)
    // reuses this key, so Square returns the same link.
    idempotencyKey:
      `cookie-checkout-${session}-${order.variation.id}-${order.lineQuantity}`,
    expires: Date.now() + 180000,
  };
  return `${order.summary}. ${checkoutQuestion(false)}`;
}

async function sendCheckoutLink(conversation, offer, options) {
  const { order } = offer;
  if (offer.editable) {
    try {
      const url = await savePhoneCart(options.env.DB, order);
      // Verify the website can resolve this order against its pickup catalog
      // before texting. Shipping-only variations may have different IDs.
      const token = new URLSearchParams(new URL(url).hash.slice(1)).get("cart");
      const preview = await fetch("https://iversoncookies.com/api/phone-cart", {
        method:"POST", redirect:"manual", signal:AbortSignal.timeout(4500),
        headers:{"Content-Type":"application/json"}, body:JSON.stringify({token})
      }).catch(()=>null);
      const cart = preview?.ok && await preview.json().catch(()=>null);
      if (!cart?.items?.length) {
        const question = offerWebsiteLink(conversation, options, "pickup");
        return "I couldn't load that order for pickup. " + (question || "Please check the pickup menu at Iverson Cookies dot com.");
      }
      await sendSms(options, `Iverson Cookies: Edit and pay within 24h: ${url} Reply STOP to opt out.`);
      conversation.lastCheckout = {sentAt:Date.now(),summary:order.summary};
      return "I sent your cart. You can make changes before paying.";
    } catch {
      return "I couldn't confirm the cart text went through. Nothing is reserved yet.";
    }
  }
  const platter = isPlatter(order.item);
  const ready = { label: offer.readyLabel ??
    earliestPickup(new Date(), { platter }).label };
  let url;
  try {
    url = await createPaymentLink(options.env, {
      ...order, prepMinutes:offer.prepMinutes, phone: options.from, idempotencyKey: offer.idempotencyKey,
    });
  } catch (error) {
    console.error("Square checkout link failed", error?.message);
    if (order.lines) return "I couldn't create that checkout. Nothing was reserved or texted. Please contact the bakery to order.";
    // Honest fallback: text the pickup website instead of the
    // loaded checkout, and say so.
    try {
      await sendSms(options, channelLinkText("pickup"));
      return "I couldn't make that checkout link, so I texted you " +
        "the pickup website instead — you can order there.";
    } catch {
      return websiteFailure;
    }
  }
  const body = `Iverson Cookies: ${order.summary} — review and pay: ${url} ` +
    `Ready for pickup ${ready.label} if you pay now ` +
    (platter ? "(allow 24 hours). " : "(allow 3 business hours). ") +
    "Reply STOP to opt out.";
  try {
    await sendSms(options, body);
  } catch (error) {
    console.error("Checkout link SMS failed", error?.message);
    return websiteFailure;
  }
  conversation.lastCheckout = {
    idempotencyKey: offer.idempotencyKey, summary: order.summary,
    sentAt: Date.now(),
  };
  if (order.lines) return "I sent the checkout link. Please review the items and pickup time before paying.";
  return `I've texted you the checkout link. Pay there and it'll be ` +
    `ready for pickup ${ready.label}.`;
}

export function offerStoreCart(conversation, options, items, now) {
  if (!options?.checkout || !options.website) return null;
  const cart = pickupCart(items);
  return cart && offerCheckoutLink(conversation, options, cart, now);
}

export function offerPickup(request, conversation, now, options) {
  const items = conversation.pendingCart;
  const cached = conversation.pendingCached ?? [];
  delete conversation.pendingCached;
  delete conversation.pendingCart;
  delete conversation.offer;
  const business = getBusinessStatus(now);
  if (!items?.length || !options || options.mode === "off" || !business.isOpen) return "";
  if (request.callId !== conversation.callId || request.status !== "COMPLETED" ||
      request.items.length + cached.length !== items.length || request.items.some(item => item.needsExactCount)) return "";
  if (options.checkout && options.website) {
    const complete = items.every(item => {
      const {flavor} = item;
      const quantity = item.quantity ?? getPricing(item).quantity;
      if (cached.includes(flavor)) return true;
      const answer = request.response?.[flavor];
      return request.items.some(i=>i.flavor===flavor && i.quantity===quantity) &&
        answer?.status==="SUFFICIENT" && (answer.confirmation?.exactQuantity ?? quantity) >= quantity;
    });
    const question = complete && offerStoreCart(conversation, options, items, now);
    if (question && conversation.offer?.editable) {
      conversation.offer.question = "I can text you a link to pay for pickup and reserve your cookies. Want me to send it?";
      return conversation.offer.question;
    }
    if (question) return question;
  }
  if (business.minutesUntilClosing <= 180) return "";
  if (options.website) {
    return items.every(({flavor}) => request.response?.[flavor]?.status === "SUFFICIENT")
      ? offerWebsite(conversation, options) : "";
  }
  const lines = [];
  for (const item of items) {
    const price = getPricing(item);
    const qty = item.quantity ?? price.quantity;
    const answer = request.response?.[item.flavor];
    if (items.length === 1 && price.success && price.quantity > qty && !item.needsExactCount &&
        answer?.status === "SUFFICIENT" && request.items[0].flavor === item.flavor && request.items[0].quantity === qty &&
        (options.mode === "demo" || hasVariation(options, item.flavor, price.quantity))) {
      const question = `The smallest pickup pack that covers ${qty} is ${price.quantity} for $${price.price}. Should I check for ${price.quantity} ${item.flavor === "Snickerdoodles" ? item.flavor : item.flavor + " cookies"}?`;
      conversation.offer = {kind:"resize", question, flavor:item.flavor, quantity:price.quantity};
      return question;
    }
    if (!price.success || price.quantity !== qty || item.needsExactCount ||
        !request.items.some(i => i.flavor === item.flavor && i.quantity === qty) ||
        !answer || answer.status !== "SUFFICIENT" || (answer.confirmation?.exactQuantity ?? qty) < qty) return "";
    if (options.mode === "live" && !hasVariation(options, item.flavor, qty)) return "";
    lines.push({ flavor: item.flavor, quantity: qty, price: price.price });
  }
  conversation.offer = { kind: "pickup", lines, id: crypto.randomUUID(), mode: options.mode, expires: Date.now() + 90000 };
  const summary = new Intl.ListFormat("en").format(lines.map(i => i.quantity + " " + i.flavor));
  return "Online pickup needs three business hours. " +
    (options.mode === "demo" ? "This is a demo. " : "") +
    "For " + summary + ", " + checkoutQuestion(true);
}

async function sendLink(offer, options) {
  const { env, from } = options;
  // Map exact packages to owner-configured Square catalog variations. Never round a caller's quantity.
  const catalog = JSON.parse(env.SQUARE_PICKUP_ITEMS);
  const line_items = offer.lines.map(({flavor, quantity}) => {
    const id = catalog[flavor + ":" + quantity];
    if (!id || typeof id !== "string") throw new Error("Missing pickup variation");
    return { catalog_object_id: id, quantity: "1" };
  });
  const result = await fetch("https://connect.squareup.com/v2/online-checkout/payment-links", {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(4000),
    headers: { Authorization: "Bearer " + env.SQUARE_ACCESS_TOKEN, "Content-Type": "application/json" },
    body: JSON.stringify({ idempotency_key: offer.id, order: {
      location_id: env.SQUARE_LOCATION_ID, line_items,
      fulfillments: [{ type: "PICKUP", state: "PROPOSED", pickup_details: {
        schedule_type: "ASAP", prep_time_duration: "PT3H", recipient: { phone_number: from },
        note: "Allow three business hours. Confirm pickup time with customer."
      }}]
    }})
  });
  if (!result.ok) return failure;
  const link = new URL((await result.json()).payment_link.url);
  if (link.protocol !== "https:" || !["square.link","checkout.square.site","squareup.com"].includes(link.hostname)) return failure;
  return sendSms(options, "Iverson Cookies pickup: review and pay at " + link.href + " Allow three business hours. Reply STOP to opt out.");
}

async function sendSms({env, from}, body) {
  const sid = env.TWILIO_ACCOUNT_SID;
  const sms = await fetch("https://api.twilio.com/2010-04-01/Accounts/" + sid + "/Messages.json", {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(4000),
    headers: { Authorization: "Basic " + btoa(sid + ":" + env.TWILIO_AUTH_TOKEN) },
    body: new URLSearchParams({ To: from, From: env.TWILIO_SMS_FROM,
      Body: body })
  });
  const smsResult = await sms.json().catch(() => ({}));
  if (!sms.ok || !smsResult.sid) {
    throw new Error(
      `SMS request failed: HTTP ${sms.status}` +
      (smsResult.code ? ` Twilio ${smsResult.code}` : ""));
  }
  if (body === channelLinkText("menu")) return "I've requested a text with the menu link.";
  if (body === websiteText) return "I've requested a text with the website link.";
  if (body === channelLinkText("pickup")) return "I've requested a text with the pickup link.";
  if (body === channelLinkText("shipping")) return "I've requested a text with the shipping link.";
  return "I've requested the text. Please review the order before paying. The link alone doesn't reserve anything.";
}

export async function answerOffer(conversation, message, options) {
  const offer = conversation.offer;
  const wantsText = /\b(?:text (?:me|the link|the website)|text it|text that|text message|sms|send (?:me )?(?:a |the )?(?:text|link|website link|payment link))\b/i.test(message);
  if (!offer && conversation.lastCheckout && Date.now()-conversation.lastCheckout.sentAt<600000 && wantsText) {
    return {response:"I already sent the checkout link. Could you check your texts?"};
  }
  if (!offer && options?.website && options.mode !== "off" && wantsText && !/don't|dont|do not|never|other number|\d/i.test(message)) {
    return {response:offerWebsite(conversation, options)};
  }
  if (!offer) {
    // Duplicate yes after a checkout link was already texted: never
    // create or send a second one.
    const last = conversation.lastCheckout;
    const plain = message.trim().replace(/[,.!?]/g, "");
    if (last && Date.now() - last.sentAt < 600000 &&
        (yes.test(plain) || wantsText)) {
      return { response: "Already sent — check your texts for the checkout link." };
    }
    if (!wantsText) return null;
    return { response: options?.mode === "live"
      ? "I need a confirmed pickup package before I can text a link. Which cookies did you want?"
      : "I can't send real texts on this line. You can order at Iverson Cookies dot com." };
  }
  const text = message.trim().replace(/[,.!?]/g, "").replace(/\s+/g, " ");
  if (offer.kind === "checkout") {
    if (no.test(text) || /\b(?:do not|don.t|dont|never|cancel|stop)\b/i.test(text)) {
      delete conversation.offer;
      return {response:"No problem. I won't text you."};
    }
    if (/^(?:can|could|would) you (?:please )?(?:send|text)(?: me)? (?:the |a |that )?(?:checkout |payment )?link(?: please)?$/i.test(text)) {
      return {response:offer.question ?? `${offer.order.summary}. Should I text this checkout link to the number you're calling from?`};
    }
    delete conversation.offer;
    if (!yes.test(text) || /^connect me$/i.test(text)) return null;
    if (!options?.checkout || Boolean(offer.editable) !== Boolean(options.cart) || offer.mode !== options.mode ||
        Date.now() >= offer.expires) {
      return {response:"That checkout offer expired. Tell me the order again and I'll set it up."};
    }
    if (offer.mode === "demo") {
      return {response:"In this demo, no text was sent and nothing was reserved."};
    }
    const previous=conversation.lastCheckout;
    const response=await sendCheckoutLink(conversation,offer,options);
    return {response,linkSent:!!conversation.lastCheckout && conversation.lastCheckout!==previous};
  }
  if (offer.kind === "website") {
    // Caller repeats their channel ("Pickup.") instead of yes/no:
    // they are still waiting for the next step. Keep the offer open
    // and re-ask shortly; the repeat guard varies it further.
    const repeatedChannel = /^(?:okay |ok )?(?:pick ?up|pickup)$/i.test(text) ? "pickup"
      : /^(?:okay |ok )?(?:ship|shipping|shipped)$/i.test(text) ? "shipping" : null;
    if (repeatedChannel && offer.channel) {
      offer.channel = repeatedChannel;
      offer.expires = Date.now() + 90000;
      conversation.orderChannel = repeatedChannel;
      return {response:`Want me to text you the ${repeatedChannel} link?`};
    }
    delete conversation.offer;
    if (no.test(text)) return {response:"No problem. I won't text you."};
    if (!/^(?:yes|yes please|yeah|yep|sure|please do|send it|yes send it|please send it)$/i.test(text)) return null;
    if (!options?.website || offer.mode !== options.mode || Date.now() >= offer.expires)
      return {response:"The website is Iverson Cookies dot com."};
    if (offer.mode === "demo") return {response:"In this demo, no text was sent. The link is Iverson Cookies dot com."};
    if (options.mode !== "live") return {response:websiteFailure};
    try { return {response:await sendSms(options, channelLinkText(offer.channel)), linkSent:true}; }
    catch (error) {
      console.error("Website link SMS failed", error?.message);
      return {response:websiteFailure};
    }
  }
  if (offer.kind === "resize") {
    if (wantsText) return {response: "I haven't confirmed that package yet. " + offer.question};
    delete conversation.offer;
    if (no.test(text)) return {response:"Okay, I'll leave it at the original count. Nothing is reserved."};
    if (yes.test(text)) return {recheck: {intent:"CHECK_INVENTORY",flavor:offer.flavor,quantity:offer.quantity}};
    return null;
  }
  if (offer.kind === "pickup" && wantsText && !yes.test(text) && !/\d|instead|actually|other number|don't|dont|not |but /i.test(text)) {
    return { response: "Would you like the pickup link sent to the number you're calling from? Please say yes or no." };
  }
  delete conversation.offer;
  if (no.test(text)) return { response: offer.kind === "pickup" ? "No problem. I won't text you." : "Okay, I won't transfer you." };
  if (!yes.test(text)) return null;
  if (offer.kind === "agent") return { transfer: true, response: options?.transfer ? "Sure thing — connecting you to the shop now, one moment." : "I can't connect you from this line yet. Our number's 301, 899, 2711." };
  if (options?.website || Date.now() >= offer.expires || offer.mode !== options?.mode) return { response: "Let me know which cookies you'd like me to check again." };
  if (offer.mode === "demo") return { response: "In this demo, no text was sent and nothing was reserved." };
  if (options.mode !== "live") return { response: failure };
  try { return { response: await sendLink(offer, options) }; }
  catch (error) {
    console.error("Pickup payment link failed", error?.message);
    return { response: failure };
  }
}
