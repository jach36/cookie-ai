import { validateTwilioRequest } from "./signature.mjs";
import { getBusinessStatus } from "../business/hours.mjs";
import { markTransferResult } from "../training/capture.mjs";

const phone = /^\+[1-9]\d{7,14}$/;

export const HANDOFF_NO_ANSWER =
  "Sorry, nobody picked up. Try us again in a bit.";

const HOUR_WORDS = [
  "midnight", "one", "two", "three", "four", "five", "six", "seven",
  "eight", "nine", "ten", "eleven", "noon",
];

function hourWord(hour) {
  if (hour === 12) return "noon";
  if (hour === 0) return "midnight";
  return HOUR_WORDS[hour % 12];
}

// Short no-answer line with today's actual closing/opening time, so
// it never recites the whole schedule or states a wrong time.
export function handoffNoAnswer(now = new Date()) {
  const status = getBusinessStatus(now);
  if (status.isOpen && status.closingHour != null) {
    const when = status.closingHour >= 18 ? "tonight" : "today";
    return "Sorry, nobody picked up. We're open till " +
      `${hourWord(status.closingHour)} ${when} — ` +
      "try us again in a bit.";
  }
  if (status.beforeOpening && status.openingHour != null) {
    return "Sorry, nobody picked up. We open at " +
      `${hourWord(status.openingHour)} today — ` +
      "try us again then.";
  }
  if (status.afterClosing) {
    return "Sorry, nobody picked up. We're closed for today — " +
      "try us again tomorrow.";
  }
  return HANDOFF_NO_ANSWER;
}

// The no-answer <Say> should sound like Cookie, not a different
// default voice. Amazon/Google relay voices map onto the matching
// TwiML Say voice format; an ElevenLabs voice id cannot be used by
// <Say>, so fall back to the closest Polly neural voice.
export function handoffSayVoice(env = {}) {
  const provider = env.VOICE_TTS_PROVIDER?.trim();
  const voice = env.VOICE_ID?.trim();
  const usable = voice && /^[\w.-]+$/.test(voice) ? voice : null;
  if (provider === "Amazon" && usable) {
    return usable.startsWith("Polly.") ? usable : `Polly.${usable}`;
  }
  if (provider === "Google" && usable) {
    return usable.startsWith("Google.") ? usable : `Google.${usable}`;
  }
  return "Polly.Matthew-Neural";
}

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
export function buildHandoffTwiml(env, handoffData, now = new Date()) {
  const agent = env?.AGENT_PHONE_NUMBER?.trim();
  if (handoffData?.reason === "live_agent" && phone.test(agent ?? "")) {
    return twiml(
      '<Dial timeout="25" answerOnBridge="true"' +
        (env?.PUBLIC_BASE_URL && env?.VOICE_PATH
          ? ` action="${escapeXml(env.PUBLIC_BASE_URL.replace(/\/$/, ""))}/voice/dial-result/${escapeXml(env.VOICE_PATH)}" method="POST"`
          : "") +
        '><Number>' +
        escapeXml(agent) +
        "</Number></Dial>" +
        `<Say voice="${escapeXml(handoffSayVoice(env))}">` +
        escapeXml(handoffNoAnswer(now)) +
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
  return buildHandoffTwiml(env, parseHandoffData(form.get("HandoffData")), deps.now ?? new Date());
}

// Twilio POSTs the <Dial> outcome here (DialCallStatus). Nobody
// picking up downgrades the training record to transfer_no_answer.
// Always hang up afterwards — the no-answer <Say> already played when
// the action URL is absent; with an action, Twilio runs this TwiML
// instead, so speak the fallback here for no-answer statuses.
export async function handleDialResult(request, env, db, deps = {}) {
  const url = new URL(request.url);
  if (
    !env?.VOICE_PATH ||
    url.pathname !== "/voice/dial-result/" + env.VOICE_PATH ||
    request.method !== "POST"
  ) {
    return new Response("Unavailable", { status: 404 });
  }
  const validate = deps.validate ?? validateTwilioRequest;
  if (!(await validate(request, env))) {
    return new Response("Forbidden", { status: 403 });
  }
  const form = new URLSearchParams(await request.text());
  const status = form.get("DialCallStatus") ?? "";
  await markTransferResult(db, form.get("From"), status);
  if (["no-answer", "busy", "failed", "canceled"].includes(status)) {
    return twiml(
      `<Say voice="${escapeXml(handoffSayVoice(env))}">` +
        escapeXml(handoffNoAnswer(deps.now ?? new Date())) +
        "</Say><Hangup/>"
    );
  }
  return twiml("<Hangup/>");
}
