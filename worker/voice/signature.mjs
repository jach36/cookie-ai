import { validateRequest } from "twilio/lib/webhooks/webhooks.js";

// Local trial diagnostic only. Never log caller data, request URLs or header values.
async function inspectUnsignedCall(request, env) {
  const headers = request.headers;
  const agent = headers.get("user-agent") || "";
  const type = headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  const form = type === "application/x-www-form-urlencoded";
  const length = Number(headers.get("content-length") || -1);
  let fields;
  if (form && length >= 0 && length <= 16384) {
    try {
      fields = new URLSearchParams(await request.clone().text());
    } catch {
      // Diagnostics must never prevent rejection of an unsigned request.
    }
  }
  const account = fields?.get("AccountSid");
  console.warn("Trial webhook diagnostic", JSON.stringify({
    headerNames: [...headers.keys()].filter(key => !key.startsWith("oai-")).slice(0, 50),
    agent: !agent ? "absent" : /twilio/i.test(agent) ? "mentions Twilio" : "other",
    contentType: form ? "form" : type === "application/json" ? "json" : "other",
    signatureHeader: headers.has("x-twilio-signature") ? "empty" : "absent",
    bodyInspected: !!fields,
    hasCallSid: fields ? !!fields.get("CallSid") : null,
    hasAccountSid: fields ? !!account : null,
    accountMatches: account && env.TWILIO_ACCOUNT_SID ? account === env.TWILIO_ACCOUNT_SID : null
  }));
}

export async function validateTwilioRequest(request, env) {
  const authToken = env.TWILIO_AUTH_TOKEN;
  const publicBaseUrl = env.PUBLIC_BASE_URL;

  const signature = request.headers.get(
    "X-Twilio-Signature"
  );

  if (!authToken || !publicBaseUrl || !signature) {
    if (!signature && env.LOCAL_DEMO === "true" && request.method === "POST") {
      await inspectUnsignedCall(request, env);
    }
    console.warn('Missing webhook configuration or signature', { hasToken: !!authToken, hasBaseUrl: !!publicBaseUrl, hasSignature: !!signature });
    return false;
  }

  try {
    const url = new URL(request.url);

    const publicUrl =
      publicBaseUrl.replace(/\/$/, "") +
      url.pathname +
      url.search;

    const params = {};

    if (request.method === "POST") {
      const formData = await request.clone().formData();

      for (const key of new Set(formData.keys())) {
        const values = formData.getAll(key);

        params[key] =
          values.length === 1 ? values[0] : values;
      }
    }

    if (validateRequest(authToken, signature, publicUrl, params)) return true;

    // Relay may sign the WSS URL advertised in TwiML instead of the HTTPS upgrade.
    if (request.method !== "GET" || url.pathname !== "/voice/relay/" ||
        request.headers.get("Upgrade")?.toLowerCase() !== "websocket" ||
        !publicUrl.startsWith("https://")) return false;

    const valid = validateRequest(authToken, signature, publicUrl.replace(/^https:/, "wss:"), params);
    if (valid) console.log("Relay validated using the published WSS URL");
    return valid;
  } catch (error) {
    console.error("Twilio validation error:", error.name);
    return false;
  }
}
