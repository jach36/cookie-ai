import test from "node:test";
import assert from "node:assert/strict";
import { runStructuredAgent } from "../worker/ai/structured-agent.mjs";
import { createConversation, memoryContext, recordStaffReply } from "../worker/ai/conversation/memory.mjs";
import { interpretTasks } from "../worker/ai/intent/tasks.mjs";
import { wantsToEndCall } from "../worker/ai/intent/signals.mjs";

const now=new Date("2026-12-22T14:00:00-05:00");
const ask=(conversation,message)=>runStructuredAgent(message,{conversation,now,baseUrl:"http://localhost:1"});

test("answered prices remain available for corrections without becoming pending questions",async()=>{
  const c=createConversation();
  await ask(c,"How many cookies come in a 20 dollar bag?");
  assert.deepEqual(c.activeTasks,[]);
  assert.equal(c.state,"RESOLVED");
  assert.equal(c.completedTasks.at(-1).quantity,28);
  assert.equal(c.pendingQuestion,null);
  const follow=await ask(c,"What about $25?");
  assert.match(follow.response,/35/);
  assert.equal(c.completedTasks.at(-1).dollarAmount,25);
  const end=await ask(c,"Okay. Thank you. Goodbye.");
  assert.ok(end.executed.results.some(t=>t.endCall));
  assert.equal(c.state,"ENDED");
  assert.equal(wantsToEndCall("Thank you. Don't hang up."),false);
  assert.equal(wantsToEndCall("Thank you. Are you open?"),false);
});
test("the pricing call does not reopen a solved request",async t=>{
  t.mock.method(globalThis,"fetch",async()=>Response.json({response:'["PRICING"]'}));
  const c=createConversation();
  assert.match((await ask(c,"What's $20 gonna get me?")).response,/28/);
  const reply=await ask(c,"No. You answered it. Thank you.");
  assert.doesNotMatch(reply.response,/\?|price|bag/i);
  assert.notEqual(reply.responseSource,"REPAIR");
});
test("the ordinary classifier sees full prior exchanges, resolved tasks and the latest message once",async()=>{
  const c=createConversation();
  for(let i=0;i<9;i++) await ask(c,"What time do you close today?");
  let input;
  const latest="Could you enlighten me about the usual arrangements?";
  await interpretTasks(latest,null,null,c,null,{name:"test",generate:async o=>{input=JSON.parse(o.prompt);return '["UNKNOWN"]'}});
  assert.equal(input.recent.length,9);
  assert.equal(input.latest,latest);
  assert.equal(input.completed.at(-1).intent,"BUSINESS_HOURS");
  assert.deepEqual(input.active,[]);
  assert.equal(createConversation().history.length,0);
  assert.equal(memoryContext(c,130).omittedTurns>0,true);
});
test("staff answers and the specific pending question enter per-call memory",async()=>{
  const c=createConversation();
  await ask(c,"Do you have any sugar cookies?");
  assert.equal(c.pendingQuestion.type,"ASK_QUANTITY");
  await ask(c,"Seven please");
  assert.equal(c.activeTasks[0].quantity,7);
  recordStaffReply(c,"I checked and there are 21 left.",true);
  assert.equal(c.activeTasks.length,0);
  assert.equal(c.completedTasks.at(-1).flavor,"Snickerdoodles");
  assert.match(memoryContext(c).recent.at(-1).assistant,/21 left/);
  assert.equal((await ask(c,"Actually make that fourteen")).detected.intents[0].quantity,14);
});

test("a side question about closing time preserves the open inventory question",async()=>{
  const c=createConversation();
  await ask(c,"Do you have any sugar cookies?");
  const question=c.pendingQuestion.text;
  await ask(c,"What time do you close today?");
  assert.equal(c.pendingQuestion.text,question);
  assert.equal(c.completedTasks.at(-1).intent,"BUSINESS_HOURS");
  const reply=await ask(c,"Seven please");
  assert.equal(reply.detected.intents[0].flavor,"Snickerdoodles");
  assert.equal(reply.detected.intents[0].quantity,7);
});
test("hours and ordering shortcuts update structured memory",async()=>{
  const c=createConversation();
  await ask(c,"What are your hours?");
  assert.equal(c.completedTasks.at(-1).intent,"BUSINESS_HOURS");
  assert.equal((await ask(c,"And Sunday?")).detected.intents[0].day,"Sunday");
  await ask(c,"How can I place an order?");
  assert.equal(c.pendingQuestion.type,"ORDER_CHANNEL");
  await ask(c,"Pickup");
  assert.equal(c.pendingQuestion,null);
  assert.equal(memoryContext(c).orderChannel,"pickup");
});
