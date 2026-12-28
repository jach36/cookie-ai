import test from "node:test";
import assert from "node:assert/strict";
import {extractDetails} from "../worker/ai/intent/tasks.mjs";
import {
  validateTaskLabels,
  wantsToEndCall
} from "../worker/ai/intent/signals.mjs";

test("JavaScript binds counts to individual menu items",()=>{
  const {intents}=extractDetails("Got seven sugar and two peanut butter cookies?",["CHECK_INVENTORY"]);
  assert.deepEqual(intents.map(i=>[i.flavor,i.quantity]),[["Snickerdoodles",7],["Peanut Butter",2]]);
});
test("Amounts retain units and the model cannot supply extra facts",()=>{
  const price = text=>extractDetails(text,["PRICING"]).intents[0];
  assert.equal(price("What's the damage for a dozen?").quantity,12);
  const budget=price("Twenty bucks worth");
  assert.equal(budget.dollarAmount,20);
  assert.ok(budget.quantity==null);
  assert.throws(()=>extractDetails("hi",[{intent:"PRICING",quantity:99}]));
});

import {interpretTasks} from "../worker/ai/intent/tasks.mjs";
const session = text=>({activeTasks:extractDetails(text,["CHECK_INVENTORY"]).intents});
const follow = async (state,text)=>(await interpretTasks(text,"offline","test",state)).intents;
test("Stock references and corrections stay with one caller",async()=>{
  const a=session("seven sugar cookies"), b=session("two peanut butter");
  assert.equal((await follow(a,"Yes yall have that in stock?"))[0].quantity,7);
  assert.equal((await follow(a,"Actually make that fourteen."))[0].quantity,14);
  assert.equal((await follow(a,"double that"))[0].quantity,28);
  assert.equal(b.activeTasks[0].quantity,2);
  await follow(a,"never mind");
  assert.deepEqual(a.activeTasks,[]);
});
test("Collect missing details and retain other flavors during edits",async()=>{
  const a=session("seven cookies");
  assert.equal((await follow(a,"sugar"))[0].quantity,7);
  const b=session("choco and sugar");
  assert.equal((await follow(b,"seven"))[0].intent,"UNKNOWN");
  assert.deepEqual((await follow(b,"seven each")).map(i=>i.quantity),[7,7]);
  assert.deepEqual((await follow(b,"make the second fourteen")).map(i=>i.quantity),[7,14]);
});

import {routeIntents} from "../worker/ai/actions/router.mjs";
import {executeTools} from "../worker/ai/actions/executor.mjs";
import {generateConversationResponse} from "../worker/ai/conversation/response.mjs";

test("Replace a single requested value without dropping its context", async()=>{
  const order=session("nine peanut butter");
  assert.equal((await follow(order,"I meant eleven"))[0].quantity,11);
  assert.equal((await follow(order,"Oatmeal raisin instead of peanut butter"))[0].quantity,11);
  assert.equal((await follow(order,"Five instead of eleven"))[0].flavor,"Oatmeal Raisin");
  assert.equal(order.activeTasks[0].quantity,5);
  assert.equal((await follow(order,"Eight instead of seventeen"))[0].intent,"UNKNOWN");
  assert.equal(order.activeTasks[0].quantity,5);
});

test("Replacement identifies one item among several",async()=>{
  const order=session("four sugar and eight peanut butter");
  const result=await follow(order,"Butter crunch instead of peanut butter");
  assert.deepEqual(result.map(i=>[i.flavor,i.quantity]),[["Snickerdoodles",4],["Butter Crunch",8]]);
  assert.equal((await follow(order,"I meant six"))[0].intent,"UNKNOWN");
});

test("Price and availability can refer to the same or independent amounts",()=>{
  const labels=["CHECK_INVENTORY","PRICING"];
  const shared=extractDetails("Have you got nine peanut butter and what would those cost?",labels);
  assert.deepEqual(shared.intents.map(i=>i.quantity),[9,9]);
  const split=extractDetails("Are three sugar available and how many for ten dollars?",labels);
  assert.deepEqual(split.intents.map(i=>[i.quantity,i.dollarAmount]),[[3,null],[null,10]]);
});

async function respond(intents) {
  const routed=routeIntents({intents});
  return generateConversationResponse(await executeTools(routed,new Date("2026-12-22T14:00:00-05:00")));
}

test("All actions receive answers and goodbye stays last",async()=>{
  const labels=["GOODBYE","MENU","TRANSFER","REWARDS_BALANCE","BUSINESS_HOURS","RESERVATION","PRICING"];
  const reply=await respond(labels.map(intent=>({intent})));
  for(const phrase of ["Snickerdoodles","transfer","balance","open till 7 tonight","prepay online","$5","Goodbye!"]) {
    assert.ok(reply.includes(phrase),reply);
  }
  assert.ok(reply.endsWith("Goodbye!"));
});

test("Different clarifications survive a successful answer",async()=>{
  const reply=await respond([{intent:"BUSINESS_HOURS"},{intent:"CHECK_INVENTORY",flavor:"Chocolate Chip"},{intent:"CHECK_INVENTORY",quantity:2}]);
  assert.match(reply,/open till 7 tonight/);
  assert.match(reply,/how many Chocolate Chip cookies/);
  assert.match(reply,/which flavor/i);
});

test("Swap direction and contrast preserve the intended item",async()=>{
  const order=session("fourteen sugar");
  const swap=await follow(order,"Replace sugar with peanut butter");
  assert.equal(swap[0].flavor,"Peanut Butter");
  assert.equal((await follow(order,"Twelve, not fourteen"))[0].quantity,12);
});

test("Pending items are acknowledged without claiming a staff check",async()=>{
  const reply=await respond([{intent:"CHECK_INVENTORY",flavor:"Peanut Butter",quantity:8},{intent:"CHECK_INVENTORY",flavor:"Butter Crunch"}]);
  assert.match(reply,/8 Peanut Butter/);
  assert.match(reply,/Butter Crunch/);
  assert.doesNotMatch(reply,/asked the bakery/);
});

test("An unrelated extra stock label cannot erase an explicit price quantity",()=>{
  const result=extractDetails("When do you close and what's the cost of twenty one cookies?",["PRICING","BUSINESS_HOURS","CHECK_INVENTORY"]);
  assert.equal(result.intents[0].quantity,21);
  assert.equal(result.intents.length,2);
});

test("Reject unrelated AI-generated intents", () => {
  const message =
    "Seven oatmeal raisin and peanut butter each";

  const labels = [
    "CHECK_INVENTORY",
    "PRICING",
    "MENU",
    "REWARDS_BALANCE",
    "GOODBYE"
  ];

  const result = validateTaskLabels(labels, message);

  assert.deepEqual(result, ["CHECK_INVENTORY"]);
});

test("Gratitude does not terminate calls", () => {
  assert.equal(wantsToEndCall("Thank you"), false);

  assert.equal(
    wantsToEndCall("I appreciate your help"),
    false
  );

  assert.equal(
    wantsToEndCall("Do not hang up"),
    false
  );
});

test("Explicit goodbyes terminate calls", () => {
  assert.equal(wantsToEndCall("Goodbye"), true);
  assert.equal(wantsToEndCall("Okay bye"), true);
  assert.equal(wantsToEndCall("That's all"), true);
});

test("Shared quantities apply to every flavor", () => {
  const result = extractDetails(
    "Chocolate chip and peanut butter fourteen each",
    ["CHECK_INVENTORY"]
  );

  assert.equal(result.intents.length, 2);

  for (const item of result.intents) {
    assert.equal(item.quantity, 14);
  }
});

test("Independent quantities remain separate", () => {
  const result = extractDetails(
    "Seven chocolate chip and fourteen peanut butter",
    ["CHECK_INVENTORY"]
  );

  assert.deepEqual(
    result.intents.map(item => item.quantity),
    [7, 14]
  );
});

