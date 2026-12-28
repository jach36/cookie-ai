import { createConversation } from "../ai/conversation/memory.mjs";
import { runStructuredAgent } from "../ai/structured-agent.mjs";
import { callOptions } from "./pickup-link.mjs";
import { validateTwilioRequest } from "./signature.mjs";
import { captureConversation } from "../training/capture.mjs";

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function buildSmsTwiml(message) {
  const text = String(message ?? "").trim().slice(0, 1500);
  const body = text
    ? `  <Message>${escapeXml(text)}</Message>\n`
    : "";
  return `<?xml version="1.0" encoding="UTF-8"?>\n<Response>\n${body}</Response>`;
}

function smsResponse(message) {
  return new Response(buildSmsTwiml(message), {
    status: 200,
    headers: {
      "Content-Type": "text/xml; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

// Short-lived per-number conversation so a two-text flow works:
// "12 snickerdoodles for pickup" -> confirm -> "yes" -> checkout
// link. In-memory per Worker isolate (best effort; a cold isolate
// just asks again), capped and expired after 10 minutes.
const smsConversations = new Map();
const SMS_CONVERSATION_TTL_MS = 600_000;

function smsConversation(from) {
  const now = Date.now();
  for (const [key, entry] of smsConversations) {
    if (now - entry.updatedAt > SMS_CONVERSATION_TTL_MS) {
      smsConversations.delete(key);
    }
  }
  let entry = smsConversations.get(from);
  if (!entry) {
    if (smsConversations.size >= 500) {
      smsConversations.delete(smsConversations.keys().next().value);
    }
    entry = { conversation: createConversation(), updatedAt: now };
    smsConversations.set(from, entry);
  }
  entry.updatedAt = now;
  return entry.conversation;
}

export function clearSmsConversations() {
  smsConversations.clear();
}

// Twilio forwards each inbound text to this webhook as a form POST.
// The reply is returned as TwiML, so Twilio sends it from the same
// number the customer texted; no separate outbound API call is needed.
export async function handleSmsWebhook(request, env, db, deps = {}, ctx = null) {
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  const validate = deps.validate ?? validateTwilioRequest;
  if (!(await validate(request, env))) {
    return new Response("Forbidden", { status: 403 });
  }

  const data = new URLSearchParams(await request.text());
  if (env.TWILIO_ACCOUNT_SID && data.get("AccountSid") !== env.TWILIO_ACCOUNT_SID) {
    return new Response("Forbidden", { status: 403 });
  }

  const from = data.get("From") ?? "";
  const body = (data.get("Body") ?? "").trim();
  const startedAt = Date.now();
  // Training capture: one record per text exchange, fire-and-forget.
  const capture = (reply, flags = {}) => {
    (deps.capture ?? captureConversation)(db, {
      channel: "sms", caller: from, startedAt,
      transcript: [
        { role: "caller", text: body, at: startedAt },
        ...(reply ? [{ role: "cookie", text: reply, at: Date.now() }] : []),
      ],
      flags,
    }, ctx);
  };

  // Twilio handles STOP/HELP opt-out keywords itself; stay silent so
  // the customer does not get two replies.
  if (/^(stop|stopall|unsubscribe|cancel|end|quit|help|info)$/i.test(body)) {
    return smsResponse("");
  }

  const conversation = smsConversation(from);
  const hasPendingOffer = Boolean(
    conversation.offer || conversation.pendingCheckout ||
    conversation.awaitingOrderChannel);

  // A2P opt-in keywords: confirm enrollment with the exact message
  // declared in the campaign registration. A "yes" answering a
  // pending checkout/link offer is consent for that text, not a
  // fresh opt-in, so it goes to the agent instead.
  if (/^(start|unstop|subscribe)$/i.test(body) ||
      (/^yes$/i.test(body) && !hasPendingOffer)) {
    const reply = "Iverson Cookies: You're opted in to text replies and requested pickup links. Message frequency varies. Message and data rates may apply. Reply HELP for help, STOP to opt out.";
    capture(reply, { resolved: true });
    return smsResponse(reply);
  }

  if (!body) {
    const reply = "Hi, this is Cookie from Iverson Cookies. Ask me about hours, flavors, or prices.";
    capture(reply, { resolved: true });
    return smsResponse(reply);
  }

  const runAgent = deps.runAgent ?? runStructuredAgent;
  try {
    const result = await runAgent(body, {
      conversation,
      callOptions: callOptions(env, true, from),
      db,
      now: new Date(),
      inventoryNow: new Date(),
      signal: AbortSignal.timeout(10000),
      ctx,
    });
    const reply = result.response || "Sorry, I couldn't answer that. Please call the bakery at 301-899-2711.";
    capture(reply, {
      transferRequested: result.transfer === true,
      unresolved: result.responseSource === "REPAIR" || !result.response,
    });
    return smsResponse(reply);
  } catch (error) {
    console.error("SMS agent error:", error.name);
    const reply = "Sorry, I'm having trouble right now. Please call the bakery at 301-899-2711.";
    capture(reply, { error: true });
    return smsResponse(reply);
  }
}
