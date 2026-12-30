import test from "node:test";
import assert from "node:assert/strict";
import { buildConversationRelayTwiml } from "../worker/voice/twiml.mjs";
import { createEndMessage } from "../worker/voice/messages.mjs";
import { handleVoiceHandoff } from "../worker/voice/handoff.mjs";
import { handleVoiceEvent } from "../worker/voice/handlers.mjs";
import { createVoiceSession } from "../worker/voice/session.mjs";

const AGENT = "+13015550100";

test("relay TwiML carries the handoff action URL when VOICE_PATH is set", () => {
  const twiml = buildConversationRelayTwiml({
    PUBLIC_BASE_URL: "https://example.com/",
    VOICE_PATH: "secret-path",
  });
  assert.match(
    twiml,
    /<Connect action="https:\/\/example\.com\/voice\/handoff\/secret-path" method="POST">/
  );
});

test("relay TwiML omits the action URL without VOICE_PATH", () => {
  const twiml = buildConversationRelayTwiml({
    PUBLIC_BASE_URL: "https://example.com",
  });
  assert.match(twiml, /<Connect>/);
  assert.doesNotMatch(twiml, /handoff/);
});

test("end message carries handoffData as a JSON string", () => {
  assert.deepEqual(createEndMessage(), { type: "end" });
  const message = createEndMessage({ reason: "live_agent", summary: "hi" });
  assert.equal(message.type, "end");
  assert.deepEqual(JSON.parse(message.handoffData), {
    reason: "live_agent",
    summary: "hi",
  });
});

function handoffRequest(fields = {}, path = "/voice/handoff/secret-path") {
  return new Request("https://example.com" + path, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields),
  });
}

const handoffEnv = { VOICE_PATH: "secret-path", AGENT_PHONE_NUMBER: AGENT };
const ok = async () => true;

test("handoff endpoint dials the business number for a live-agent handoff", async () => {
  const response = await handleVoiceHandoff(
    handoffRequest({
      HandoffData: JSON.stringify({ reason: "live_agent", summary: "person please" }),
    }),
    handoffEnv,
    { validate: ok }
  );
  assert.equal(response.status, 200);
  const twiml = await response.text();
  assert.match(twiml, /<Dial timeout="25" answerOnBridge="true">/);
  assert.match(twiml, new RegExp("<Number>" + AGENT.replace("+", "\\+") + "</Number>"));
  assert.match(twiml, /Sorry, nobody picked up/);
  assert.match(twiml, /<Say voice="Polly\.Matthew-Neural">/);
  assert.doesNotMatch(twiml, /callerId/);
});

test("handoff endpoint hangs up on a normal session end", async () => {
  for (const fields of [{}, { HandoffData: "not json" }, { HandoffData: '{"reason":"done"}' }]) {
    const response = await handleVoiceHandoff(handoffRequest(fields), handoffEnv, {
      validate: ok,
    });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /<Response><Hangup\/><\/Response>/);
  }
});

test("handoff endpoint rejects bad signatures and wrong paths", async () => {
  const bad = await handleVoiceHandoff(handoffRequest({}), handoffEnv, {
    validate: async () => false,
  });
  assert.equal(bad.status, 403);

  const wrong = await handleVoiceHandoff(
    handoffRequest({}, "/voice/handoff/wrong"),
    handoffEnv,
    { validate: ok }
  );
  assert.equal(wrong.status, 404);
});

async function relayTurn(env, simulationTime) {
  const session = createVoiceSession();
  session.env = env;
  const sent = [];
  const socket = { readyState: 1, send: message => sent.push(JSON.parse(message)) };
  await handleVoiceEvent(
    { type: "setup", sessionId: "s1", callSid: "CA1", from: "+13015550123" },
    session,
    socket,
    null
  );
  session.simulationTime = new Date(simulationTime);
  await handleVoiceEvent(
    { type: "prompt", last: true, voicePrompt: "Can I talk to a person?" },
    session,
    socket,
    null
  );
  return sent.slice(1); // drop the greeting
}

test("relay transfers when configured and open", async () => {
  const sent = await relayTurn(
    { AGENT_PHONE_NUMBER: AGENT },
    "2026-12-28T14:00:00-05:00" // Monday 2 PM Eastern
  );
  assert.equal(sent[0].type, "text");
  assert.equal(sent[0].token, "Sure thing — connecting you to the shop now, one moment.");
  assert.equal(sent[1].type, "end");
  assert.equal(JSON.parse(sent[1].handoffData).reason, "live_agent");
});

test("relay does not transfer after closing", async () => {
  const sent = await relayTurn(
    { AGENT_PHONE_NUMBER: AGENT },
    "2026-12-28T20:00:00-05:00" // Monday 8 PM Eastern, closed
  );
  assert.equal(sent.length, 1);
  assert.match(sent[0].token, /closed right now/);
  assert.match(sent[0].token, /10 AM to 8 PM/);
  assert.doesNotMatch(sent[0].token, /Eastern/);
});

test("relay does not transfer when no agent number is configured", async () => {
  const sent = await relayTurn({}, "2026-12-28T14:00:00-05:00");
  assert.equal(sent.length, 1);
  assert.match(sent[0].token, /can't transfer/);
});
