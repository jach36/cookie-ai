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
  assert.match(response, /8 PM/);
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
  assert.match((await ask("Do you ship internationally?")).response, /don't have confirmed/);
});

test("model can select a known fact for an unfamiliar paraphrase", async t => {
  t.mock.method(globalThis, "fetch", async (_, options) => {
    assert.match(JSON.parse(options.body).system, /nonprofits/);
    return Response.json({response: '["FAQ_fundraising"]'});
  });
  assert.match((await ask("Could you support our school benefit?")).response, /raise money/);
});
