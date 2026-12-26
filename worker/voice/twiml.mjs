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

export function buildConversationRelayTwiml(env) {
  const relayUrl = buildRelayUrl(
    env.PUBLIC_BASE_URL
  );

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<Response>",
    "  <Connect>",
    `    <ConversationRelay url="${escapeXml(relayUrl)}" />`,
    "  </Connect>",
    "</Response>"
  ].join("\n");
}

export function createRelayResponse(env) {
  return new Response(
    buildConversationRelayTwiml(env),
    {
      status: 200,
      headers: {
        "Content-Type": "text/xml; charset=utf-8",
        "Cache-Control": "no-store"
      }
    }
  );
}