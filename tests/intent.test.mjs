import test from "node:test";
import assert from "node:assert/strict";
import { simpleIntent, cleanIntents, wantsTransfer } from "../worker/ai/intent/signals.mjs";
import { detectIntent } from "../worker/ai/intent/intent.mjs";

test("A predicted transfer requires an affirmative human handoff", () => {
  for (const text of ["Please do not transfer me", "Is the owner there today?", "Tell me a joke", "I don't want to talk to the manager"]) {
    assert.equal(wantsTransfer(text), false);
    assert.equal(cleanIntents([{intent:"TRANSFER"}],text)[0].intent,"UNKNOWN");
  }
  assert.equal(wantsTransfer("Could you please connect me with a staff member?"), true);
});

test("Duplicate model actions collapse without losing distinct flavors", () => {
  const first = { intent: "CHECK_INVENTORY", flavor: "Chocolate Chip", quantity: 14 };
  const second = { ...first, flavor: "Butter Crunch" };
  assert.deepEqual(cleanIntents([first, second, first, {intent:"UNKNOWN"}],""), [first,second]);
});

test("Direct routing yields validated fields without calling a model", async () => {
  const {intents} = await detectIntent("Have you got any 6 chocolate chip cookies left?", "invalid:");
  assert.equal(intents[0].flavor,"Chocolate Chip");
  assert.equal(intents[0].quantity,6);
  assert.equal(intents[0].dollarAmount,null);
  assert.equal((await detectIntent("How late are you open on Wednesdays?", "invalid:")).intents[0].day,"Wednesday");
});

test("Ambiguous counts and multiple questions stay with the model", () => {
  for(const text of ["Do you have peanut butter for 20 kids?", "Got any sugar cookies and how much are they?", "Do you have forty snickerdoodles?", "Do you have pecan chocolate chip?", "Do you have chocolate chip at 3:30?"]) {
    assert.equal(simpleIntent(text), null, text);
  }
});

test("Independent clauses retain spoken order and all flavors", async () => {
  const result = await detectIntent("Are you open Thursday and do you have snickerdoodles and peanut butter?", "invalid:");
  assert.deepEqual(result.intents.map(i => i.intent), ["BUSINESS_HOURS","CHECK_INVENTORY","CHECK_INVENTORY"]);
  assert.deepEqual(result.intents.map(i => i.flavor), [null,"Snickerdoodles","Peanut Butter"]);
  assert.equal(simpleIntent("Do you have snickerdoodles and peanut butter, seven each?"), null);
});

test("A short utterance cannot trigger a hallucinated tool list", () => {
  const items = ["BUSINESS_HOURS","PRICING","RESERVATION","GOODBYE"].map(intent => ({intent}));
  assert.deepEqual(cleanIntents(items,"You're very kind"),[{intent:"GENERAL"}]);
  assert.deepEqual(cleanIntents([{intent:"GOODBYE"}],"Please keep talking"),[{intent:"UNKNOWN"}]);
});

test("Conversational fallback separates small talk from unresolved bakery facts", () => {
  const unknown = [{intent:"UNKNOWN"}];
  assert.equal(cleanIntents(unknown, "Who won the Super Bowl")[0].intent, "GENERAL");
  assert.equal(cleanIntents(unknown, "Where is your store?")[0].intent, "UNKNOWN");
  assert.equal(simpleIntent("Could I chat with whoever is in charge?").intents[0].intent,"TRANSFER");
});

test("Hours questions keep the requested future day", () => {
  const cases = [
    ["What time do you open tomorrow?", "tomorrow"],
    ["What are your hours on Saturday?", "Saturday"],
    ["What time do you open next Saturday?", "next Saturday"],
    ["What are your hours this weekend?", "this weekend"],
    ["What time do you open on December 28?", "december 28"],
    ["What are your Christmas Day hours?", "christmas day"],
  ];

  for (const [text, day] of cases) {
    const intent = simpleIntent(text)?.intents[0];
    assert.equal(intent?.intent, "BUSINESS_HOURS", text);
    assert.equal(intent?.day, day, text);
  }
});
