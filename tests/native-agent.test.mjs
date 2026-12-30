import test from "node:test";
import assert from "node:assert/strict";
import { runAgent } from "../worker/ai/native/agent.mjs";
import { amountHints, parseCall, toolsForTurn } from "../worker/ai/native/tools.mjs";
import { createConversation } from "../worker/ai/conversation/memory.mjs";
import { updateInventory, clearInventory } from "../worker/inventory/cache.mjs";

const now = new Date("2026-12-22T14:00:00-05:00");
const call = (name, args = {}) => ({ function:{ name, arguments:args } });
const toolReply = (...calls) => ({role:"assistant",content:"",tool_calls:calls});
const say = content => ({role:"assistant",content});
const mock = (...replies) => async () => replies.shift();
const price = call("getPricing",{dollarAmount:20});
const hours = call("getBusinessHours");
const staff = call("requestEmployeeConfirmation");

test("Only known, strictly typed tools can run", () => {
  assert.equal(toolsForTurn(false).length,5);
  assert.equal(toolsForTurn(true).length,6);
  for (const invalid of [
    call("transferCall"),call("constructor"),call("getMenu",{db:"untrusted"}),
    call("checkInventory",{flavor:"unknown",quantity:1}),
    call("checkInventory",{flavor:"Chocolate Chip",quantity:-1}),
    call("getPricing",{quantity:5,dollarAmount:10}),
    call("getPricing",{dollarAmount:8}),call("getPricing",{quantity:"10"}),
    call("requestEmployeeConfirmation",{items:[]}),
  ]) assert.equal(parseCall(invalid),null);
});

test("Ollama receives tool results, and unsupported facts cannot replace them", async () => {
  let sent;
  const result = await runAgent("When do you close and what comes in a $20 bag?",{
    now, complete: async messages => {
      if(messages.length===2) return toolReply(hours,price);
      sent = messages.slice(-2);
      return say("The bakery closes at midnight. You get 99 cookies.");
    },
  });
  assert.deepEqual(sent.map(m=>m.tool_name),["getBusinessHours","getPricing"]);
  assert.ok(sent.every(m=>m.role==="tool"));
  assert.match(result.response,/open till 8 tonight/);
  assert.match(result.response,/28 regular/);
  assert.doesNotMatch(result.response,/99|midnight/);
});

test("No-tool chat retains role-separated history and stays isolated", async () => {
  const conversation = createConversation();
  await runAgent("Hello",{conversation,complete:mock(say("Hi there!"))});
  let roles;
  const result = await runAgent("How are you?",{conversation,complete:async messages=>{
    roles = messages.map(m=>m.role);
    return say("I'm great, thanks!");
  }});
  assert.deepEqual(roles,["system","user","assistant","user"]);
  assert.equal(result.response,"I'm great, thanks!");
  assert.equal(createConversation().history.length,0);
});

test("Budget and counts cannot be swapped", async () => {
  assert.deepEqual(amountHints("twenty dollars and a dozen"),{money:[20],counts:[12]});
  const result = await runAgent("20 dollars",{complete:mock(toolReply(call("getPricing",{quantity:20})))});
  assert.equal(result.trace.length,0);
});

test("Menu and prepayment are supported, and repeated actions stop", async () => {
  let calls=0;
  const result = await runAgent("menu and holds",{now,complete:async()=>{
    calls++;
    return toolReply(call("getMenu"),call("explainPrepayment"),call("getMenu"));
  }});
  assert.equal(calls,2);
  assert.equal(result.trace.length,2);
  assert.match(result.response,/Snickerdoodles/);
  assert.match(result.response,/prepay online/);
  assert.match(result.response,/no card details over the phone/);
});

test("Excess tool calls and ungrounded stock claims are rejected", async () => {
  const result = await runAgent("help",{complete:mock(toolReply(...Array(11).fill(hours)))});
  assert.equal(result.trace.length,0);
  const unsafe = await runAgent("any left?",{complete:mock(say("There are 100 available."))});
  assert.doesNotMatch(unsafe.response,/100/);
});

test("Rounds are bounded even if every call is different", async () => {
  let rounds = 0;
  const steps = [hours,call("getMenu"),call("explainPrepayment"),price];
  await runAgent("store info",{now,complete:async()=>toolReply(steps[rounds++])});
  assert.equal(rounds,3);
});

test("Staff requests need a fresh unresolved lookup and caller-supplied quantity", async () => {
  const conversation = { ...createConversation(), callId:"local" };
  let writes=0;
  const db = {prepare(){writes++;throw new Error("No DB access expected")}};
  for (const action of [staff,call("checkInventory",{flavor:"Chocolate Chip",quantity:99})]) {
    const result = await runAgent("any chocolate chip?",{now,conversation,db,complete:mock(toolReply(action))});
    assert.equal(result.executed.results.length,0);
  }
  assert.equal(writes,0);
});

test("Missing quantities and cached inventory do not notify staff", async () => {
  const lookup = quantity => call("checkInventory",{flavor:"sugar",quantity});
  const q = await runAgent("sugar?",{now,complete:mock(toolReply(lookup()),say("yes"))});
  assert.match(q.response,/how many Snickerdoodles/);
  updateInventory("Snickerdoodles",30,now.getTime());
  try {
    const cached=await runAgent("7 sugar",{now,complete:mock(toolReply(lookup(7)),say("guaranteed"))});
    assert.match(cached.response,/30 snickerdoodles/i);
    assert.doesNotMatch(cached.response,/guaranteed/);
  } finally {clearInventory()}
});

test("Tool failures preserve verified information",async()=>{
  const result=await runAgent("hours",{now,complete:mock(toolReply(hours))});
  assert.match(result.response,/open till 8 tonight/);
  assert.equal(result.source,"NATIVE_FALLBACK");
});
