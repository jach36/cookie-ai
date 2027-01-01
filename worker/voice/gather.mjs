import { runHybridAgent } from "../ai/hybrid.mjs";
import { recordStaffReply, rememberSpoken } from "../ai/conversation/memory.mjs";
import { speechHints } from "../ai/intent/speech.mjs";
import { getCallGreeting } from "./messages.mjs";
import { runStructuredAgent } from "../ai/structured-agent.mjs";
import { createConversation } from "../ai/conversation/memory.mjs";
import { cancelRequest, findRequest } from "../inventory/requests/repository.mjs";
import { buildConfirmedReply } from "./inventory-listener.mjs";
import { HANDOFF_NO_ANSWER } from "./handoff.mjs";
import { getBusinessStatus } from "../business/hours.mjs";
import { captureConversation } from "../training/capture.mjs";
import { guardRepeatedResponse } from "../ai/conversation/repeat-guard.mjs";

const escape = text => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const say = text => text ? '<Say voice="Polly.Matthew-Neural">' + escape(text) + '</Say>' : "";
const xml = body => new Response("<Response>" + body + "</Response>", {
  headers: { "Content-Type": "text/xml", "Cache-Control": "no-store" }
});
const finish = text => xml(say(text) + "<Hangup/>");
const goodbye = "Thanks for calling Iverson Cookies. Goodbye!";
const timeout = "I'm sorry, I couldn't confirm that in time. Please try again later.";
const maxHops = 10;
const CONNECTING = "Sure thing — connecting you to the shop now, one moment.";
// Agent copy phrases connecting its own way (old and new); recognize both
// when a transfer turns out not to be possible.
const CONNECTING_VARIANTS = [CONNECTING, "I'll try connecting you now."];

export async function handleGather({ options, db, data, key, ctx, businessNow = new Date(), endpoint }) {
  const callId = data.get("CallSid");
  if (!callId) return new Response("Missing CallSid", { status: 400 });

  // Only consume a step once, and only for the call that created it.
  const take = (id, kind) => db.prepare(
    "DELETE FROM checks WHERE id=? AND result=? AND expires>? AND json_extract(payload,'$.callId')=? RETURNING payload"
  ).bind(id, kind, Date.now(), callId).first();
  const save = (id, kind, payload) => db.prepare(
    "INSERT INTO checks (id,payload,expires,result) VALUES(?,?,?,?)"
  ).bind(id, JSON.stringify({ callId, ...payload }), Date.now() + 90000, kind).run();

  const row = key && await take(key, "gather");
  if (key && !row) return finish("Sorry, that session has expired. Please call again.");
  const state = row ? JSON.parse(row.payload) : { conversation: { ...createConversation(), callId }, hops: 0,
    capture: { caller: data.get("From"), startedAt: Date.now(), transcript: [], flags: {} } };
  state.capture ??= { caller: data.get("From"), startedAt: Date.now(), transcript: [], flags: {} };
  const captureTurn = (role, text) => {
    if (text?.trim()) state.capture.transcript.push({ role, text: text.trim(), at: Date.now() });
  };
  // Session-level anti-repeat: state persists across gather hops, so
  // the last spoken line is available on every turn.
  const guard = (text, message) => {
    if (!text?.trim()) return text;
    const guarded = guardRepeatedResponse(state.lastSpokenResponse, text, {
      message, orderChannel: state.conversation.orderChannel,
    });
    state.lastSpokenResponse = guarded;
    state.conversation.lastResponse = guarded;
    return guarded;
  };
  const finishCapture = text => { text = guard(text); captureTurn("cookie", text); saveCapture(); return xml(say(text) + "<Hangup/>"); };
  let captureSaved = false;
  const saveCapture = () => {
    if (captureSaved) return;
    captureSaved = true;
    captureConversation(db, {
      id: callId, channel: "voice", caller: state.capture.caller,
      startedAt: state.capture.startedAt,
      transcript: state.capture.transcript, flags: state.capture.flags,
    }, ctx, options?.env?.ALLOW_UNSIGNED_TRIAL_CALLS === "true" ? {} : options?.env);
  };

  async function next(text, pause = 0) {
    if (state.hops >= maxHops) {
      if (state.requestId) await cancelRequest(db, state.requestId);
      return finishCapture(pause ? timeout : text + " " + goodbye);
    }
    state.hops++;
    const id = crypto.randomUUID();
    await save(id, "gather", state);
    const action = escape(endpoint + "?step=" + id);
    if (pause) {
      return xml(say(text) + '<Pause length="' + pause + '"/><Redirect method="POST">' + action + '</Redirect>');
    }
    return xml('<Gather input="speech" action="' + action + '" method="POST" speechTimeout="auto" timeout="7" language="en-US" hints="' + escape(speechHints) + '">' + say(text) + '</Gather>' + say(goodbye));
  }

  if (!key) { const greeting = getCallGreeting(); state.conversation.opening = greeting; state.lastSpokenResponse = greeting; captureTurn("cookie", greeting); return next(greeting); }

  if (state.requestId) {
    const request = await findRequest(db, state.requestId);
    if (!request || request.callId !== callId) return finishCapture(timeout);
    if (request.status === "PENDING") {
      state.polls++;
      if (state.polls < 6) return next(state.polls === 2 ? "Thanks for waiting. I'm still checking." : "", 5);
      await cancelRequest(db, state.requestId);
    }
    delete state.requestId;
    const reply = guard(request.status === "COMPLETED"
      ? buildConfirmedReply(request, state.conversation, businessNow, options)
      : timeout);
    recordStaffReply(state.conversation,reply,request.status==="COMPLETED");
    captureTurn("cookie", reply);
    return next(reply);
  }

  async function respond(turn) {
    state.conversation = turn.conversation;
    delete state.job;
    if ((turn.transfer || turn.directTransfer) && options?.transfer &&
        getBusinessStatus(businessNow).isOpen) {
      state.capture.flags.transferRequested = true;
      state.capture.flags.transferred = true;
      state.lastSpokenResponse = turn.directTransfer ? CONNECTING : turn.text;
      captureTurn("cookie", state.lastSpokenResponse);
      saveCapture();
      const dialAction = endpoint.replace(/\/voice\/[^/]+$/, "/voice/dial-result/") +
        endpoint.split("/voice/")[1];
      return xml(say(turn.directTransfer ? CONNECTING : turn.text) + '<Dial timeout="25" answerOnBridge="true" action="' + escape(dialAction) + '" method="POST"><Number>' + escape(options.transfer) + "</Number></Dial>" + say(HANDOFF_NO_ANSWER) + "<Hangup/>");
    }
    if (turn.transfer || turn.directTransfer) {
      const closed = getBusinessStatus(businessNow).isOpen === false;
      turn = { ...turn, text: closed
        ? "The bakery is closed right now, so I can't connect you to a person. We're open Monday through Saturday, 10 AM to 8 PM, and Sunday, noon to 6 PM."
        : CONNECTING_VARIANTS.reduce(
            (text, variant) => text.replace(variant, "I can't transfer this call right now."),
            turn.text) };
    }
    if (turn.transfer || turn.directTransfer) state.capture.flags.transferRequested = true;
    if (turn.end) { state.capture.flags.resolved = true; return finishCapture(turn.text); }
    turn = { ...turn, text: guard(turn.text) };
    rememberSpoken(state.conversation,turn.text);
    captureTurn("cookie", turn.text);
    if (turn.requestId) {
      state.requestId = turn.requestId;
      state.polls = 0;
      return next(turn.text, 5);
    }
    return next(turn.text);
  }

  if (state.job) {
    const ready = await take(state.job, "gather-result");
    if (ready) return respond(JSON.parse(ready.payload));
    if (++state.polls >= 4) return finishCapture(timeout);
    return next("", 3);
  }

  const input = data.get("SpeechResult")?.trim().slice(0, 260);
  if (input) captureTurn("caller", input);
  if (!input || (!state.conversation.offer && /^no thanks[.! ]*$/i.test(input)) || /^(bye|goodbye|hang up|that's all)[.! ]*$/i.test(input)) return finishCapture(goodbye);

  // A slow model must not keep the trial webhook open past its five-second deadline.
  const conversation = structuredClone(state.conversation);
  const agent = options?.env?.RELAY_AGENT === "tools" ? runHybridAgent : runStructuredAgent;
  const turn = agent(input, { db, conversation, callOptions: options, now: businessNow, inventoryNow: new Date(), signal: AbortSignal.timeout(10000), ctx })
    .then(({ response, executed, transfer }) => ({
      transfer,
      directTransfer: executed.results.some(item => item.type === "REQUEST_TRANSFER"),
      conversation,
      text: response || "What can I do for you?",
      requestId: executed.results.find(item => item.requestId)?.requestId,
      end: executed.results.some(item => item.endCall)
    }))
    .catch(() => ({ conversation: state.conversation, text: "Sorry, could you repeat that?" }));

  if (!ctx?.waitUntil) return respond(await turn);
  let timer;
  const fast = await Promise.race([turn, new Promise(resolve => {
    timer = setTimeout(() => resolve(null), 2200);
  })]);
  clearTimeout(timer);
  if (fast) return respond(fast);
  state.job = crypto.randomUUID();
  state.polls = 0;
  ctx.waitUntil(turn.then(result => save(state.job, "gather-result", result)));
  return next("One moment, please.", 3);
}

// A caller may hang up before the next speech webhook. Use the last saved
// step, without consuming it or running another customer-facing turn.
export async function finishGatherCall(db, callId, ctx, env) {
  const row = await db.prepare(
    "SELECT payload FROM checks WHERE result='gather' AND expires>? AND json_extract(payload,'$.callId')=? ORDER BY expires DESC LIMIT 1"
  ).bind(Date.now(),callId).first();
  if (!row) return;
  const {capture} = JSON.parse(row.payload);
  if (!capture) return;
  await captureConversation(db, {...capture, id:callId, channel:"voice",
    flags:{...capture.flags,callerHungUp:true}},ctx,env);
}
