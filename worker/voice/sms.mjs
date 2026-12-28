import { createConversation } from "../ai/conversation/memory.mjs";
import { runStructuredAgent } from "../ai/structured-agent.mjs";
import { callOptions } from "./pickup-link.mjs";
import { validateTwilioRequest } from "./signature.mjs";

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

  // Twilio handles STOP/HELP opt-out keywords itself; stay silent so
  // the customer does not get two replies.
  if (/^(stop|stopall|unsubscribe|cancel|end|quit|help|info)$/i.test(body)) {
    return smsResponse("");
  }

  // A2P opt-in keywords: confirm enrollment with the exact message
  // declared in the campaign registration.
  if (/^(start|unstop|subscribe|yes)$/i.test(body)) {
    return smsResponse("Iverson Cookies: You're opted in to text replies and requested pickup links. Message frequency varies. Message and data rates may apply. Reply HELP for help, STOP to opt out.");
  }

  if (!body) {
    return smsResponse("Hi, this is Cookie from Iverson Cookies. Ask me about hours, flavors, or prices.");
  }

  const runAgent = deps.runAgent ?? runStructuredAgent;
  try {
    const result = await runAgent(body, {
      conversation: createConversation(),
      callOptions: callOptions(env, true, from),
      db,
      now: new Date(),
      inventoryNow: new Date(),
      signal: AbortSignal.timeout(10000),
      ctx,
    });
    return smsResponse(result.response || "Sorry, I couldn't answer that. Please call the bakery at 301-899-2711.");
  } catch (error) {
    console.error("SMS agent error:", error.name);
    return smsResponse("Sorry, I'm having trouble right now. Please call the bakery at 301-899-2711.");
  }
}
