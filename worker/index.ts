import { route } from './phone.mjs';
import handler from "vinext/server/fetch-handler";
import { runWithConnectorBinding } from "../lib/connector-context";
import type { ConnectorBinding } from "../lib/connector-contract.mjs";
import { handleRelay } from "./voice/relay.mjs";
import { handleSmsWebhook } from "./voice/sms.mjs";
import { validateTwilioRequest } from "./voice/signature.mjs";
import { handleSquareWebhook } from "./square/webhook.mjs";
import { handleVoiceHandoff, handleDialResult } from "./voice/handoff.mjs";
import { handleTraining } from "./training/api.mjs";
import { handleCompliancePage } from "./compliance-pages.mjs";
import { staffEmail } from "./auth/staff.mjs";

const worker = {
  async fetch(request: Request, env: Cloudflare.Env, ctx: ExecutionContext<{ CONNECTORS?: ConnectorBinding }>) {
    // Simulate an authenticated owner during local development.
    const url = new URL(request.url);

    // Public A2P compliance pages (/texting, /privacy, /terms):
    // no auth, so carriers/reviewers can open them directly.
    const compliance = handleCompliancePage(request, env);
    if (compliance) return compliance;

    // Twilio forwards inbound SMS to this webhook; the reply goes
    // back as TwiML. SMS_PATH defaults to the voice path secret.
    // Square catalog updates: verified webhook triggers a catalog sync.
    if (url.pathname === "/webhooks/square") {
      return handleSquareWebhook(request, env, env.DB, ctx);
    }

    // ConversationRelay session end (live-agent handoff): Twilio
    // POSTs here for the next TwiML, which dials the business number.
    if (url.pathname.startsWith("/voice/handoff/")) {
      return handleVoiceHandoff(request, env);
    }

    // <Dial> outcome callback: marks transfer_no_answer in training data.
    if (url.pathname.startsWith("/voice/dial-result/")) {
      return handleDialResult(request, env, env.DB);
    }

    // Training-loop review (staff-authenticated, same guard as counter).
    const training = await handleTraining(request, env, env.DB);
    if (training) return training;

    const smsPath = env.SMS_PATH || env.VOICE_PATH;
    if (smsPath && url.pathname === "/sms/" + smsPath) {
      return handleSmsWebhook(request, env, env.DB, {}, ctx);
    }

    // Twilio ConversationRelay connection
    if (url.pathname === "/voice/relay/") {
      if (
        request.method !== "GET" ||
        request.headers.get("Upgrade")?.toLowerCase() !== "websocket"
      ) {
        return new Response("Expected WebSocket connection", {
          status: 426
        });
      }

      const isValid = await validateTwilioRequest(request, env);

      if (!isValid) {
        console.warn("Rejected unauthorized relay connection");

        return new Response("Forbidden", {
          status: 403
        });
      }

      console.log("Authenticated Twilio relay connection");

      const isLocalSimulation =
        env.LOCAL_DEMO === "true" &&
        ["localhost", "127.0.0.1"].includes(url.hostname) &&
        url.searchParams.has("test");

      return handleRelay(request, env.DB, {
        env, simulator: isLocalSimulation, ctx
      });
    }

      if (url.pathname === "/voice/relay-test") {
    const isLocal =
      env.LOCAL_DEMO === "true" &&
      ["localhost", "127.0.0.1"].includes(url.hostname);

    const origin = request.headers.get("Origin");

    if (!isLocal || origin !== url.origin) {
      return new Response("Unavailable", {
        status: 404
      });
    }

    return handleRelay(request, env.DB, {
      env, simulator: true, ctx
    });
  }

    const isLocalDemo =
      env.LOCAL_DEMO === "true" &&
      ["localhost", "127.0.0.1"].includes(url.hostname);
    if (isLocalDemo) {
      const headers = new Headers(request.headers);

      headers.set("oai-authenticated-user-id", "local-developer");
      headers.set("oai-authenticated-user-email", "demo@example.com");

      request = new Request(request, { headers });
    }

    // Counter page: same staff guard as /counter and /training
    // (allowlisted oai identity or verified Cloudflare Access JWT).
    // Access-authenticated staff get oai headers injected so the
    // existing page renders the counter instead of a sign-in prompt.
    if (url.pathname === "/" && !isLocalDemo) {
      const email = await staffEmail(request, env);
      if (!email) return new Response("Unavailable", { status: 404 });
      if (!request.headers.has("oai-authenticated-user-id")) {
        const headers = new Headers(request.headers);
        headers.set("oai-authenticated-user-id", `access:${email}`);
        headers.set("oai-authenticated-user-email", email);
        request = new Request(request, { headers });
      }
    }
    if (/^\/(counter$|practice$|voice\/)/.test(new URL(request.url).pathname)) return route(request, env, ctx);
    let binding = ctx.props?.CONNECTORS;
    // Local preview emulates the same request-scoped capability. This branch and
    // the auxiliary service binding are absent from production builds.
    if (import.meta.env.DEV && !binding && env.CONNECTORS) {
      const preview = env.CONNECTORS;
      const expiresAt = Date.now() + 60_000;
      binding = {
        async getContext() {
          if (Date.now() >= expiresAt) return { status: "request_context_expired" };
          return preview.getContext?.() ?? { status: "binding_unavailable" };
        },
        async invoke(connectorId, actionName, args) {
          if (Date.now() >= expiresAt) {
            return { status: "request_context_expired", message: "This request has expired. Please try again." };
          }
          return preview.invoke(connectorId, actionName, args);
        },
      };
    }
    return runWithConnectorBinding(binding, () => handler.fetch(request, env, ctx));
  },
};

export default worker;

