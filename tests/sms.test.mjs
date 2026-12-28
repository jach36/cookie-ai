import test from "node:test";
import assert from "node:assert/strict";
import { buildSmsTwiml, handleSmsWebhook } from "../worker/voice/sms.mjs";
import { buildConversationRelayTwiml } from "../worker/voice/twiml.mjs";

function smsRequest(body, from = "+13015550123") {
  return new Request("https://example.com/sms/secret", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      AccountSid: "ACtest",
      From: from,
      To: "+13015550199",
      Body: body,
    }),
  });
}

const env = { TWILIO_ACCOUNT_SID: "ACtest" };
const ok = async () => true;

test("inbound SMS is answered with TwiML from the agent", async () => {
  const response = await handleSmsWebhook(smsRequest("What time do you open tomorrow?"), env, null, {
    validate: ok,
    runAgent: async message => ({ response: `Answer to: ${message}` }),
  });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /<Message>Answer to: What time do you open tomorrow\?<\/Message>/);
});

test("unsigned SMS webhooks are rejected", async () => {
  const response = await handleSmsWebhook(smsRequest("hi"), env, null, {
    validate: async () => false,
    runAgent: async () => ({ response: "no" }),
  });
  assert.equal(response.status, 403);
});

test("STOP gets no duplicate reply", async () => {
  const response = await handleSmsWebhook(smsRequest("STOP"), env, null, {
    validate: ok,
    runAgent: async () => { throw new Error("agent must not run"); },
  });
  assert.equal(await response.text(), buildSmsTwiml(""));
});

test("SMS TwiML escapes XML", () => {
  assert.match(buildSmsTwiml("5 < 6 & 7 > 2"), /5 &lt; 6 &amp; 7 &gt; 2/);
});

test("ConversationRelay voice comes from the environment", () => {
  const twiml = buildConversationRelayTwiml({
    PUBLIC_BASE_URL: "https://example.com",
    VOICE_TTS_PROVIDER: "ElevenLabs",
    VOICE_ID: "21m00Tcm4TlvDq8ikWAM-v4",
    VOICE_LANGUAGE: "en-US",
  });
  assert.match(twiml, /ttsProvider="ElevenLabs"/);
  assert.match(twiml, /voice="21m00Tcm4TlvDq8ikWAM-v4"/);
  assert.match(twiml, /language="en-US"/);
});

test("ConversationRelay defaults when no voice is configured", () => {
  const twiml = buildConversationRelayTwiml({ PUBLIC_BASE_URL: "https://example.com" });
  assert.doesNotMatch(twiml, /ttsProvider|voice=/);
});

test("opt-in keywords return the A2P confirmation message", async () => {
  for (const keyword of ["START", "UNSTOP", "SUBSCRIBE"]) {
    const response = await handleSmsWebhook(smsRequest(keyword), env, null, { validate: ok });
    const text = await response.text();
    assert.match(text, /opted in to text replies/);
    assert.match(text, /Message and data rates may apply/);
    assert.match(text, /STOP to opt out/);
  }
});
