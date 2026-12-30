import test from "node:test";
import assert from "node:assert/strict";
import { runStructuredAgent } from "../worker/ai/structured-agent.mjs";
import { createConversation } from "../worker/ai/conversation/memory.mjs";

function caller(t) {
  const conversation = createConversation();
  const now = new Date("2026-12-22T14:00:00-05:00");
  t.mock.method(globalThis, "fetch", async (_, init) => {
    const input = JSON.parse(init.body);
    return Response.json({response:input.format ? '["UNKNOWN"]' : "I'm doing great, thanks for asking!"});
  });
  return message => runStructuredAgent(message, {conversation, now});
}

test("December 26 call transcript: switch from hours to stock and recover split speech", async t => {
  const ask = caller(t);
  await ask("Hello, how are you doing?");
  assert.match((await ask("Are you guys open today?")).response,/open till 8 tonight/i);
  const uncertain = await ask("I'd like to check if there are any stickers.");
  assert.match(uncertain.response,/did you mean Snickerdoodles/i);
  assert.deepEqual(uncertain.executed.results,[]);
  for (const phrase of ["no, I want to see if there are any snicker doodles","I want to I want some snicker doodles"]) {
    assert.match((await ask(phrase)).response,/how many Snickerdoodles/i);
  }
  assert.equal((await ask("nine")).detected.intents[0].quantity,9);
});

test("confirmation carries a quantity once, never acting on a guess",async t=>{
  const ask=caller(t);
  assert.match((await ask("Do you have 7 peenut butter cookies?")).response,/did you mean Peanut Butter/i);
  const result=await ask("yes please");
  assert.equal(result.detected.intents[0].flavor,"Peanut Butter");
  assert.equal(result.detected.intents[0].quantity,7);
});

test("rejecting a guess and changing topics clears the suggestion",async t=>{
  const ask=caller(t);
  await ask("Do you have stickers?");
  assert.match((await ask("no")).response,/flavor/i);
  assert.match((await ask("I need oat meal raisin")).response,/how many Oatmeal Raisin/i);
  assert.match((await ask("What time do you close?")).response,/open till 8 tonight/i);
  assert.doesNotMatch((await ask("Do you print stickers for bags?")).response,/Snickerdoodles/i);
});

test("a qualified or mixed request cannot use the single-flavor shortcut",async()=>{
  const {stockSpeech} = await import("../worker/ai/intent/speech.mjs");
  for(const text of ["Do you have gluten free Chocolate Chip?", "Do you have peanut butter and snicker doodles?", "I want to know the price of Double Fudge"]) {
    assert.equal(stockSpeech(text),null);
  }
});

test("a sound-alike without a spelling match needs explicit confirmation",async t=>{
  const ask=caller(t);
  assert.match((await ask("Do you have peenoot butter?")).response,/did you mean Peanut Butter/i);
  assert.match((await ask("No, I want double fudge")).response,/how many Double Fudge/i);
});

test("unresolved corrections give the model the recent exchange and latest speech", async t=>{
  const conversation=createConversation();
  conversation.history.push({customer:"Is this the bakery?",assistant:"Yes, this is Iverson Cookies."});
  let prompt;
  t.mock.method(globalThis,"fetch",async (_,init)=>{
    const input=JSON.parse(init.body);
    if(input.format) prompt=input.prompt;
    return Response.json({response:'["MENU"]'});
  });
  await runStructuredAgent("Sorry, I meant the lineup of treats",{conversation});
  const context=JSON.parse(prompt);
  assert.equal(context.latest,"Sorry, I meant the lineup of treats");
  assert.equal(context.recent[0].customer,"Is this the bakery?");
});
