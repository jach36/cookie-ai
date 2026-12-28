import test from "node:test";
import assert from "node:assert/strict";
import { runStructuredAgent } from "../worker/ai/structured-agent.mjs";
import { createConversation } from "../worker/ai/conversation/memory.mjs";
import {
  guardRepeatedResponse, isNearIdenticalResponse,
} from "../worker/ai/conversation/repeat-guard.mjs";
import { SYSTEM_PROMPT } from "../worker/ai/conversation/personality.mjs";
import { catalogAnswerForMessage, normalizeCatalog } from "../worker/square/catalog.mjs";
import { MENU } from "../worker/business/menu.mjs";
import { handleGather } from "../worker/voice/gather.mjs";

// Regression tests from a real labeled-bad call (2026-12-28): Cookie
// listed every platter size/channel/notice period, then repeated the
// same pickup paragraph verbatim three times while the caller kept
// saying "Pickup." waiting for a link offer.

const NOW = new Date("2026-12-28T14:00:00-05:00");
const callOptions = {
  website: true, mode: "live", from: "+13015550123",
  env: {
    TWILIO_ACCOUNT_SID: "ACtest", TWILIO_AUTH_TOKEN: "token",
    TWILIO_SMS_FROM: "+13015550100", PICKUP_MODE: "website",
  },
};
const ask = (message, conversation) => runStructuredAgent(message, {
  conversation, callOptions, now: NOW, baseUrl: "http://127.0.0.1:1",
});

test("labeled call: short answers, link offer, no verbatim repeat", async t => {
  const sent = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    sent.push({ url: String(url), body: options.body });
    return Response.json({ sid: "SMtest" });
  });

  const conversation = createConversation();
  const replies = [];
  const say = async message => {
    const { response } = await ask(message, conversation);
    replies.push(response);
    return response;
  };

  // Greeting already asked "What can I do for you?"; "Hey" must not
  // get the same question back.
  assert.equal(await say("Hey."), "Hey! What are you looking for?");

  // Existence question: yes + channels + website. No price dump.
  const platter = await say("Do you have a cookie platter?");
  assert.equal(platter,
    "Yes, we have cookie platters for pickup or shipping. " +
    "You can see more on the website.");
  assert.ok(platter.length < 110);
  assert.doesNotMatch(platter, /\$|24 hours|60|120/);

  assert.equal(await say("okay. Then how do I place an order?"),
    "You can order online for pickup or shipping. Which would you like?");

  // Pickup choice: short how-to + link offer, no address/order number.
  const pickup = await say("Pickup.");
  assert.equal(pickup,
    "Order online at iversoncookies.com, at least three hours ahead. " +
    "Want me to text you the pickup link?");
  assert.doesNotMatch(pickup, /Branch Avenue|order number|24 hours/);

  // Caller repeats "Pickup." — short re-offer, never the paragraph.
  assert.equal(await say("Okay. Pickup."),
    "Want me to text you the pickup link?");
  const third = await say("Pickup.");
  assert.notEqual(third, replies.at(-2));
  assert.match(third, /iversoncookies\.com|Anything else/);

  // No two consecutive Cookie turns repeat.
  for (let i = 1; i < replies.length; i++) {
    assert.equal(isNearIdenticalResponse(replies[i - 1], replies[i]), false,
      `turn ${i} repeats turn ${i - 1}: ${replies[i]}`);
  }

  // A yes still runs the consent/send flow for the pickup link.
  assert.equal(await say("Yes"), "I've requested a text with the pickup link.");
  assert.equal(sent.length, 1);
  assert.match(sent[0].url, /api\.twilio\.com/);
  assert.match(String(sent[0].body.get("Body")), /mode=pickup/);
});

test("order flow: shipping choice gets short answer and link offer", async () => {
  const conversation = createConversation();
  assert.match((await ask("How do I order?", conversation)).response,
    /pickup or shipping/);
  assert.equal((await ask("Shipping", conversation)).response,
    "Order online at iversoncookies.com for shipping. " +
    "Want me to text you the shipping link?");
  assert.equal((await ask("No thanks", conversation)).response,
    "No problem. I won't text you.");
});

test("repeat guard swaps identical and near-identical lines", () => {
  const line = "Order online at least three hours ahead and pick up here.";
  assert.equal(isNearIdenticalResponse(line, line), true);
  assert.equal(isNearIdenticalResponse(line, line.toLowerCase()), true);
  assert.equal(isNearIdenticalResponse(line, "We're open till seven."), false);

  assert.equal(guardRepeatedResponse(line, line, { orderChannel: "pickup" }),
    "Want me to text you the pickup link?");
  const offer = "Want me to text you the pickup link?";
  assert.notEqual(
    guardRepeatedResponse(offer, offer, { orderChannel: "pickup" }), offer);
  assert.equal(guardRepeatedResponse(line, "Anything else?", {}),
    "Anything else?");
});

test("catalog price: named size only, shipping not quoted pickup prices", () => {
  const snapshot = { items: normalizeCatalog([{
    type: "ITEM", id: "ITEM1", present_at_all_locations: true,
    item_data: { name: "Party Platter", variations: [
      { type: "ITEM_VARIATION", id: "V60", present_at_all_locations: true,
        item_variation_data: { name: "60 cookies",
          price_money: { amount: 3500, currency: "USD" } } },
      { type: "ITEM_VARIATION", id: "V120", present_at_all_locations: true,
        item_variation_data: { name: "120 cookies",
          price_money: { amount: 6500, currency: "USD" } } },
    ] },
  }], null) };

  assert.equal(
    catalogAnswerForMessage(snapshot, "How much is the 60 cookie platter?", MENU),
    "The party platter's $35 for 60 cookies.");
  const shipped = catalogAnswerForMessage(
    snapshot, "How much is a party platter shipped?", MENU);
  assert.match(shipped, /^For pickup,/);
  assert.match(shipped, /Shipping prices are on the website\.$/);
});

test("gather path does not repeat the previous spoken line", async () => {
  const line = "Order online at iversoncookies.com, at least three hours ahead.";
  const state = {
    conversation: { ...createConversation(), callId: "CA1", orderChannel: "pickup" },
    hops: 0, job: "job-1", polls: 0, lastSpokenResponse: line,
    capture: { caller: "+13015550123", startedAt: Date.now(), transcript: [], flags: {} },
  };
  const rows = {
    gather: { payload: JSON.stringify(state) },
    "gather-result": { payload: JSON.stringify({
      conversation: state.conversation, text: line, end: false }) },
  };
  const db = { prepare: () => ({ bind: (...args) => ({
    first: async () => rows[args[1]] ?? null, run: async () => {},
  }) }) };
  const data = new FormData();
  data.set("CallSid", "CA1");
  const response = await handleGather({
    options: {}, db, data, key: "step-1",
    businessNow: NOW, endpoint: "https://example.com/voice",
  });
  const twiml = await response.text();
  assert.doesNotMatch(twiml, /at least three hours ahead/);
  assert.match(twiml, /Want me to text you the pickup link\?/);
});

test("model prompt carries the brevity rule", () => {
  assert.match(SYSTEM_PROMPT, /Answer only the question asked/);
  assert.match(SYSTEM_PROMPT, /do not list every size, price/i);
  assert.match(SYSTEM_PROMPT, /Never repeat/);
});
