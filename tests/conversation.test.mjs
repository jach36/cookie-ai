import test from "node:test";
import assert from "node:assert/strict";
import { runAgent } from "../worker/ai/native/agent.mjs";
import { createConversation } from "../worker/ai/conversation/memory.mjs";
import { ASSIST } from "../worker/ai/conversation/recovery.mjs";
import { turn } from "../worker/dialog.mjs";

function session(complete = async () => ({content:"What flavor are you looking for?"})) {
  const conversation = createConversation();
  const now = new Date("2026-12-22T14:00:00-05:00");
  return text => runAgent(text, {conversation, complete, now});
}

test("Unclear audio and ungrounded flavor prompts recover without a stock check", async () => {
  for (const text of ["Um...", "the thing um er", "blargh"]) {
    const result = await session()(text);
    assert.equal(result.response, ASSIST);
    assert.deepEqual(result.trace, []);
    assert.equal(turn(text,{},true).reply, ASSIST);
  }
});

test("An inventory request can collect the flavor after the count", async () => {
  const ask = session();
  assert.match((await ask("Do you have 7 cookies left?")).response,/Which cookies/);
  assert.deepEqual((await ask("sugar")).trace[0].args,{flavor:"Snickerdoodles",quantity:7});
});

test("Short menu references survive a switch to hours and a correction", async () => {
  const ask = session();
  assert.match((await ask("Y'all got any choco left?")).response,/Chocolate Chip/);
  assert.match((await ask("Yo how late yall open till?")).response,/7 PM/);
  assert.deepEqual((await ask("just a couple")).trace[0].args,{flavor:"Chocolate Chip",quantity:2});
  assert.equal((await ask("nah actually make that seven")).trace[0].args.quantity,7);
  assert.equal((await ask("double that")).trace[0].args.quantity,14);
  await ask("start over");
  assert.deepEqual((await ask("just a couple")).trace,[]);
});

test("Ask once about ambiguous counts, then apply each to both flavors", async () => {
  const ask = session();
  assert.match((await ask("Got choco and sugar?")).response,/each/);
  assert.match((await ask("seven")).response,/each/);
  assert.deepEqual((await ask("each")).trace.map(c=>c.args.quantity),[7,7]);
});

test("Model interpretations of indirect flavor descriptions need confirmation", async () => {
  const ask = session(async messages=>{
    assert.match(messages[0].content,/informal English/);
    return {content:"",tool_calls:[{function:{name:"checkInventory",arguments:{flavor:"Double Fudge",quantity:7}}}]};
  });
  const guess = await ask("Could I get seven of those brownie looking ones?");
  assert.match(guess.response,/Do you mean Double Fudge/);
  assert.deepEqual(guess.trace,[]);
  assert.deepEqual((await ask("yep")).trace[0].args,{flavor:"Double Fudge",quantity:7});
});

test("Unclear budget and nut choices get a specific follow-up",async()=>{
  const ask=session();
  assert.match((await ask("Lemme get a dub worth")).response,/dollars/);
  assert.match((await ask("choco with nuts")).response,/Pecan or Chocolate Chip with Walnut/);
});
