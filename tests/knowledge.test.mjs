import test from "node:test";
import assert from "node:assert/strict";
import { runStructuredAgent } from "../worker/ai/structured-agent.mjs";
import { createConversation } from "../worker/ai/conversation/memory.mjs";
import { matchKnowledge } from "../worker/ai/knowledge.mjs";
import handbook from "../worker/business/knowledge.json" with { type: "json" };

const ask = (message, conversation = createConversation()) => runStructuredAgent(message, {
  conversation, now: new Date("2026-12-22T14:00:00-05:00"), baseUrl: "http://127.0.0.1:1"
});

test("published topics match with punctuation and have sources", () => {
  for (const fact of handbook.facts) {
    assert.equal(matchKnowledge(fact.topics[0] + "?"), "FAQ_" + fact.id);
    assert.ok(fact.sources.every(key => handbook.sources[key]));
  }
});

test("answers store questions alongside operations", async () => {
  const {response} = await ask("Where are you located and what time do you close?");
  assert.match(response, /3813 Branch Avenue/);
  assert.match(response, /open till 7 tonight/);
  assert.match((await ask("Where are you inside the mall?")).response, /Chipotle/);
  assert.match((await ask("Do you offer party platters?")).response, /platters/);
});

test("an FAQ detour preserves the pending flavor", async () => {
  const state = createConversation();
  await ask("Do you have any sugar cookies?", state);
  await ask("Do you ship?", state);
  const {detected} = await ask("Seven please", state);
  assert.equal(detected.intents[0].quantity, 7);
  assert.equal(detected.intents[0].flavor, "Snickerdoodles");
});

test("unsupported policies and allergies never get affirmative answers", async () => {
  assert.match((await ask("Are your platters nut-free?")).response, /can't verify/);
  assert.match((await ask("Do you ship internationally?")).response, /only ship within the continental US/);
});

test("model can select a known fact for an unfamiliar paraphrase", async t => {
  t.mock.method(globalThis, "fetch", async (_, options) => {
    assert.match(JSON.parse(options.body).system, /nonprofits/);
    return Response.json({response: '["FAQ_fundraising"]'});
  });
  assert.match((await ask("Could you support our school benefit?")).response, /help with fundraisers/);
});

test("pickup and shipping answers match the published Square menus", async () => {
  // First answers are short; detail arrives when asked for.
  const shipping = (await ask("Do you ship?")).response;
  assert.match(shipping, /continental US/);
  assert.doesNotMatch(shipping, /baked to order|Alaska|gift note/);
  assert.doesNotMatch(shipping, /every state/);
  assert.match((await ask("How long does shipping take?")).response,
    /baked to order and ship within one to two business days/);
  assert.match((await ask("How much is shipping?")).response, /ZIP code/);
  const platters = (await ask("Do you offer party platters?")).response;
  assert.equal(platters,
    "Yes, we have cookie platters for pickup or shipping. " +
    "You can see more on the website.");
  assert.match((await ask("How much is a platter?")).response, /\$35 for 60/);
  assert.match((await ask("How much is a platter shipped?")).response, /\$50 for 60/);
  assert.match((await ask("How much notice for a platter?")).response, /24 hours/);
  assert.doesNotMatch((await ask("Tell me about the monthly box")).response, /\$48/);
  assert.match((await ask("How much is the monthly box?")).response, /\$48 for three months/);
  const pickup = (await ask("How soon can I pick up?")).response;
  assert.match(pickup, /three hours ahead/);
  assert.doesNotMatch(pickup, /Branch Avenue|order number|24 hours/);
});
