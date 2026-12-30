import test from "node:test";
import assert from "node:assert/strict";
import { runHybridAgent } from "../worker/ai/hybrid.mjs";
import { createConversation } from "../worker/ai/conversation/memory.mjs";
import { catalogAnswerForMessage } from "../worker/square/catalog.mjs";
import { offerWebsiteLink, callOptions } from "../worker/voice/pickup-link.mjs";

function session(){
  const conversation=createConversation();
  const env={AI:{async run(){throw Error("offline");}},PICKUP_MODE:"website",
    TWILIO_SMS_FROM:"mock",TWILIO_ACCOUNT_SID:"mock",TWILIO_AUTH_TOKEN:"mock"};
  const callOptionsForTest=callOptions(env,true,"+12025550123");
  const ask=message=>runHybridAgent(message,{conversation,callOptions:callOptionsForTest,
    now:new Date("2026-12-30T10:54:44-05:00")});
  return {ask,conversation,options:callOptionsForTest};
}
test("directions replay advances from address to landmarks to clarification",async()=>{
  for(const followup of ["Yeah. But I can't I can't find you. Where where are you?","I'm still lost","Could you be more specific?","Where are you guys located?"]){
    const {ask}=session();
    assert.match((await ask("Where are you guys located?")).response,/3813/);
    const second=await ask(followup);
    assert.match(second.response,/Chipotle.*Mama Lucia/i);
    assert.match(second.response,/entrance|store/i);
    const third=await ask("Where are you guys located?");
    assert.doesNotMatch(third.response,/3813|anything else/i);
    assert.match(third.response,/entrance|store|shop|team/i);
  }
});
test("a request to repeat is distinct from a request for more detail",async()=>{
  const {ask}=session();
  const first=await ask("What's your address?");
  assert.equal((await ask("Could you repeat that?")).response,first.response);
  assert.match((await ask("What time do you close today?")).response,/8/);
  assert.match((await ask("New Year's Day?")).response,/New Year's Day.*confirmed/);
  assert.match((await ask("And on Sunday?")).response,/Sunday/i);
});
test("follow-ups generalize across handbook topics without hijacking a new request",async()=>{
  const {ask}=session();
  await ask("Do you ship cookies?");
  assert.match((await ask("Tell me more.")).response,/business days/);
  assert.match((await ask("Where are you located?")).response,/3813/);
  assert.match((await ask("How many cookies come in a 20 dollar bag?")).response,/28/);
});
test("successful SMS plus gratitude closes naturally without another offer or order claim",async t=>{
  const {ask,conversation,options}=session();
  const send=t.mock.method(globalThis,"fetch",async()=>Response.json({sid:"mock"}));
  offerWebsiteLink(conversation,options,"pickup");
  await ask("Yes.");
  const reply=await ask("Well, thank you.");
  assert.match(reply.response,/welcome/i);
  assert.doesNotMatch(reply.response,/order|confirm|\?/i);
  assert.ok(reply.executed.results.some(r=>r.endCall));
  assert.equal(send.mock.callCount(),1);
});
test("gratitude never overrides pending consent or a new question",async()=>{
  const {ask,conversation,options}=session();
  offerWebsiteLink(conversation,options,"pickup");
  assert.ok(!(await ask("Thanks!")).executed.results.some(r=>r.endCall));
  assert.match((await ask("Thanks, where are you located?")).response,/3813/);
});
test("named treats get a focused answer and no stock promise",async()=>{
  const {ask}=session();
  const {response}=await ask("Do you have a M and M cookies?");
  assert.match(response,/M and M|M&M/i);
  assert.doesNotMatch(response,/brownies|strawberry/i);
  assert.match(response,/confirm|stock/i);
});
test("quote both catalog sizes when the caller did not choose one",()=>{
  const snapshot={items:["Medium","Small"].map(size=>({name:size+" Cookie Platter",variations:[{priceCents:size==="Medium"?8700:5200}]}))};
  assert.match(catalogAnswerForMessage(snapshot,"How much is the cookie platter?"),/medium.*87.*small.*52/i);
});

test("unrecognized phrasing gets prior subject and a grounded follow-up option in one model pass",async()=>{
  const {ask,options}=session();
  await ask("What's the shop address?");
  const calls=[];
  options.env.AI.run=async (_,input)=>{
    calls.push(input.messages);
    return {response:{labels:["FAQ_landmarks"]}};
  };
  const result=await ask("I'm circling the building and drawing a blank");
  assert.equal(calls.length,1);
  assert.match(calls[0][0].content,/previous topic was FAQ_location.*FAQ_landmarks/);
  assert.equal(JSON.parse(calls[0][1].content).subject.topic,"FAQ_location");
  assert.match(result.response,/Chipotle/);
});

test("a new topic supersedes directions and repeated trouble offers help without transferring",async()=>{
  const {ask,conversation}=session();
  await ask("What's your address?");
  await ask("I'm still lost.");
  await ask("Could you be more specific?");
  const reply=await ask("I'm still lost.");
  assert.equal(conversation.offer.kind,"agent");
  assert.match(reply.response,/connect/i);
  assert.ok(!reply.transfer);
  const other=session();
  await other.ask("What's your address?");
  await other.ask("What time do you close?");
  assert.doesNotMatch((await other.ask("Tell me more")).response,/Chipotle/);
});
