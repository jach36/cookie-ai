import { validateTwilioRequest } from "./signature.mjs";

const phone = /^\+[1-9]\d{7,14}$/;

export const HANDOFF_NO_ANSWER =
  "I'm sorry, no one is available to take your call right now. " +
  "Our regular hours are Monday through Saturday, 10 AM to 7 PM, " +
  "and Sunday, noon to 5 PM Eastern. Please try again during " +
  "those hours. Thanks for calling Iverson Cookies.";

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function twiml(body) {
  return new Response(
    '<?xml version="1.0" encoding="UTF-8"?>\n<Response>' + body + "</Response>",
    {
      status: 200,
      headers: {
        "Content-Type": "text/xml; charset=utf-8",
        "Cache-Control": "no-store",
      },
    }
  );
}

export function parseHandoffData(raw) {
  if (!raw || typeof raw !== "string") return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

// TwiML Twilio runs after the ConversationRelay session ends.
// A live-agent handoff dials the business number (which rings both
// employees; first pickup wins). Any other session end just hangs up.
// No callerId is set, so employees see the customer's number.
export function buildHandoffTwiml(env, handoffData) {
  const agent = env?.AGENT_PHONE_NUMBER?.trim();
  if (handoffData?.reason === "live_agent" && phone.test(agent ?? "")) {
    return twiml(
      '<Dial timeout="25" answerOnBridge="true"><Number>' +
        escapeXml(agent) +
        "</Number></Dial>" +
        '<Say voice="Polly.Joanna">' +
        escapeXml(HANDOFF_NO_ANSWER) +
        "</Say><Hangup/>"
    );
  }
  return twiml("<Hangup/>");
}

export async function handleVoiceHandoff(request, env, deps = {}) {
  const url = new URL(request.url);
  if (
    !env?.VOICE_PATH ||
    url.pathname !== "/voice/handoff/" + env.VOICE_PATH ||
    request.method !== "POST"
  ) {
    return new Response("Unavailable", { status: 404 });
  }

  const validate = deps.validate ?? validateTwilioRequest;
  if (!(await validate(request, env))) {
    return new Response("Forbidden", { status: 403 });
  }

  const form = new URLSearchParams(await request.text());
  return buildHandoffTwiml(env, parseHandoffData(form.get("HandoffData")));
}
