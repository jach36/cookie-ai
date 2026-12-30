import { speechHints } from "../ai/intent/speech.mjs";

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function buildRelayUrl(publicBaseUrl) {
  if (!publicBaseUrl) {
    throw new Error("Missing PUBLIC_BASE_URL");
  }

  const url = new URL(publicBaseUrl);

  if (url.protocol !== "https:") {
    throw new Error("PUBLIC_BASE_URL must use HTTPS");
  }

  url.protocol = "wss:";
  url.pathname = "/voice/relay/";
  url.search = "";
  url.hash = "";

  return url.toString();
}

const TTS_PROVIDERS = new Set(["Google", "Amazon", "ElevenLabs"]);

export function buildConversationRelayTwiml(env, forwardedFrom) {
  const relayUrl = buildRelayUrl(
    env.PUBLIC_BASE_URL
  );

  // Cookie's voice is chosen here, when Twilio connects the call.
  // Set VOICE_TTS_PROVIDER (Google, Amazon, or ElevenLabs) and
  // VOICE_ID in the Worker environment; unset means Twilio's default.
  const attributes = [`url="${escapeXml(relayUrl)}"`];
  attributes.push(`hints="${escapeXml("Iverson Cookies," + speechHints)}"`);
  const provider = env.VOICE_TTS_PROVIDER?.trim();
  const voice = env.VOICE_ID?.trim();
  if (provider && TTS_PROVIDERS.has(provider)) {
    attributes.push(`ttsProvider="${provider}"`);
    if (provider === "ElevenLabs") {
      attributes.push('elevenlabsTextNormalization="on"');
    }
  }
  if (voice && /^[\w.-]+$/.test(voice)) {
    attributes.push(`voice="${escapeXml(voice)}"`);
  }
  const language = env.VOICE_LANGUAGE?.trim();
  if (language && /^[a-z]{2,3}-[A-Z]{2}$/.test(language)) {
    attributes.push(`language="${language}"`);
  }

  // When the relay session ends (for example, a live-agent handoff),
  // Twilio POSTs to this action URL for the next TwiML. The secret
  // voice path keeps the endpoint unguessable; the handler also
  // validates Twilio's signature.
  const voicePath = env.VOICE_PATH?.trim();
  const connectAttributes = voicePath
    ? ` action="${escapeXml(
        env.PUBLIC_BASE_URL.replace(/\/$/, "") +
        "/voice/handoff/" +
        encodeURIComponent(voicePath)
      )}" method="POST"`
    : "";

  const googleVoice = env.GOOGLE_VOICE_NUMBER?.trim();
  const delayPickup = /^\+[1-9]\d{1,14}$/.test(googleVoice) && forwardedFrom === googleVoice;

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<Response>",
    // Twilio keeps ringing only when Pause is the first verb.
    ...(delayPickup ? ['  <Pause length="5" />'] : []),
    `  <Connect${connectAttributes}>`,
    `    <ConversationRelay ${attributes.join(" ")} />`,
    "  </Connect>",
    "</Response>"
  ].join("\n");
}

export function createRelayResponse(env, forwardedFrom) {
  return new Response(
    buildConversationRelayTwiml(env, forwardedFrom),
    {
      status: 200,
      headers: {
        "Content-Type": "text/xml; charset=utf-8",
        "Cache-Control": "no-store"
      }
    }
  );
}