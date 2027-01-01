import { getCallGreeting } from "./voice/messages.mjs";
import { SignJWT } from "jose";
import { processMessage } from "./ai/agent.mjs";
import { createConversation } from "./ai/conversation/memory.mjs";
import { ASSIST, emptySpeech } from "./ai/conversation/recovery.mjs";
import { findRequest, cancelRequest } from "./inventory/requests/repository.mjs";
import {
  runStructuredAgent
} from "./ai/structured-agent.mjs";


export function sdkEnabled(env) {
  return env.ENABLE_VOICE_SDK === "true" && Boolean(env.TWILIO_API_KEY_SECRET) &&
    /^AC[0-9a-f]{32}$/i.test(env.TWILIO_ACCOUNT_SID) &&
    /^SK[0-9a-f]{32}$/i.test(env.TWILIO_API_KEY_SID) &&
    /^AP[0-9a-f]{32}$/i.test(env.TWILIO_TWIML_APP_SID);
}

const json = data => Response.json(data, { headers: { "Cache-Control": "no-store" } });
const unavailable = () => new Response("Unavailable", { status: 404 });

async function issueToken(env) {
  const now = Math.floor(Date.now()/1000);
  const key = env.TWILIO_API_KEY_SID;
  const ticket = crypto.randomUUID();
  const token = await new SignJWT({ grants: {
    identity: "cookie_demo",
    voice: { outgoing: { application_sid: env.TWILIO_TWIML_APP_SID } },
  } })
    .setProtectedHeader({ alg: "HS256", typ: "JWT", cty: "twilio-fpa;v=1" })
    .setIssuer(key).setSubject(env.TWILIO_ACCOUNT_SID).setJti(key + "-" + now)
    .setIssuedAt(now).setExpirationTime(now + 300)
    .sign(new TextEncoder().encode(env.TWILIO_API_KEY_SECRET));
  await env.DB.prepare("INSERT INTO checks VALUES(?, '{}', ?, 'sdk-ticket')")
    .bind(ticket, Date.now()+90000).run();
  return json({ token, ticket });
}

export async function browserVoice(req, env, data = null) {
  const local = !data;
  const url = new URL(req.url);
  const db = env.DB;
  let session, text, op, engine = "classic";
  if (local) {
    if (env.LOCAL_DEMO !== "true" || !["localhost","127.0.0.1"].includes(url.hostname) ||
        req.method !== "POST" || req.headers.get("origin") !== url.origin ||
        req.headers.get("content-type") !== "application/json") return unavailable();
    const body = await req.json().catch(() => null);
    if (!body) return unavailable();
    if (body.op === "status") return json({ enabled: sdkEnabled(env) });
    if (body.op === "token") return sdkEnabled(env) ? issueToken(env) : unavailable();
    ({ session, text, op } = body);
    const supportedEngines = [
      "classic",
      "native",
      "structured"
    ];

    engine = supportedEngines.includes(body.engine)
      ? body.engine
      : "classic";
  } else {
    if (!sdkEnabled(env) || data.get("AccountSid") !== env.TWILIO_ACCOUNT_SID || !data.get("CallSid")) return unavailable();
    session = url.searchParams.get("step");
    text = data.get("SpeechResult");
    if (!session) {
      const ticket = await db.prepare("DELETE FROM checks WHERE id=? AND result='sdk-ticket' AND expires>? RETURNING id")
        .bind(data.get("CookieTicket") || "", Date.now()).first();
      if (!ticket) return unavailable();
    }
  }

  const now = Date.now();
  const kind = local ? "ai-local" : "ai-sdk";
  const row = session && await db.prepare("SELECT payload FROM checks WHERE id=? AND result=? AND expires>?")
    .bind(session, kind, now).first();
  if (session && !row) return local ? json({ reply:"Session expired. Start a new conversation.", end:true }) : unavailable();
  const state = row ? JSON.parse(row.payload) : {
    conversation: { ...createConversation(), callId: local ? crypto.randomUUID() : data.get("CallSid") },
  };
  if (!local && state.conversation.callId !== data.get("CallSid")) return unavailable();
  if (session) {
    const used = await db.prepare("DELETE FROM checks WHERE id=? AND result=?").bind(session,kind).run();
    if (!used.meta.changes) return unavailable();
  } else {
    await db.prepare("DELETE FROM checks WHERE result IN ('sdk-ticket','ai-local','ai-sdk') AND expires<=?").bind(now).run();
  }

  let reply, end = false, source, tools;
  if (op === "end") {
    if (state.pending) await cancelRequest(db, state.pending);
    return json({ end:true });
  }
  if (state.pending) {
    const request = await findRequest(db,state.pending);
    if (request?.status === "PENDING") reply = "";
    else {
      state.pending = null;
      reply = request?.status === "COMPLETED" ? request.items.map(({flavor,quantity}) => {
        const a = request.response[flavor];
        if (a.status === "SOLD_OUT") return flavor + " sold out.";
        if (a.confirmation.exactQuantity != null) return flavor + ": " + a.confirmation.exactQuantity + " left.";
        return flavor + ": " + (a.status === "SUFFICIENT" ? "enough" : "not enough") + " for " + quantity + ".";
      }).join(" ") + " Nothing is reserved." : "I couldn't confirm the count in time.";
    }
    if (local && reply && state.conversation.history.length) {
      state.conversation.history.at(-1).assistant = reply;
      state.conversation.lastResponse = reply;
    }
  } else if (!session && !text) {
    reply = getCallGreeting();
  } else if (typeof text !== "string" || emptySpeech(text)) {
    reply = ASSIST;
  } else if (/(?:\d[ -]*){4,}|card number|cvv|security code/i.test(text)) {
    reply = "Please don't share payment information. I can help with hours, prices and inventory.";
  } else {
    text = text.slice(0,260);
    const fallback = () => ASSIST;
    try {
      let result;

      if (local && engine === "structured") {
        result = await runStructuredAgent(text, {
          env,
          conversation: state.conversation,
          db
        });

      } else if (local && engine === "native") {
        const { runAgent } = await import(
          "./ai/native/agent.mjs"
        );

        result = await runAgent(text, {
          env,
          conversation: state.conversation,
          db
        });

      } else {
        result = await processMessage(
          text,
          new Date(),
          state.conversation,
          db,
          env
        );
      }

      tools = result.trace?.map(call => call.name);
      source = result.source;
      state.pending = result.executed.results.find(r => r.requestId)?.requestId;
      end = result.executed.results.some(r => r.endCall);
      reply = result.response || ( end ? "Thanks for calling Iverson Cookies!" : fallback());
      
    } catch {
      source = "FALLBACK";
      reply = fallback();
    }
    // Follow-ups need the pending items, not a saved transcript.
    if (!local) {
      state.conversation.history = [];
    }
  }
  const id = "ai-" + crypto.randomUUID();
  if (!end) await db.prepare("INSERT INTO checks VALUES(?,?,?,?)")
    .bind(id,JSON.stringify(state),Date.now()+300000,kind).run();
  if (local) return json({ session:id, reply, end, source, tools, waiting:Boolean(state.pending) });
  const escape = s => s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
  const action = escape((env.PUBLIC_BASE_URL || url.origin) + url.pathname + "?step=" + id);
  const say = reply ? "<Say>" + escape(reply) + "</Say>" : "";
  const body = end ? say + "<Hangup/>" : state.pending
    ? say + '<Pause length="3"/><Redirect method="POST">' + action + '</Redirect>'
    : '<Gather input="speech" speechTimeout="auto" action="' + action + '">' + say + '</Gather><Hangup/>';
  return new Response("<Response>"+body+"</Response>",{headers:{"Content-Type":"text/xml","Cache-Control":"no-store"}});
}
