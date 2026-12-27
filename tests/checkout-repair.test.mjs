import test from "node:test";
import assert from "node:assert/strict";
import { callOptions, offerPickup, answerOffer } from "../worker/voice/pickup-link.mjs";
import { runStructuredAgent } from "../worker/ai/structured-agent.mjs";
import { createConversation } from "../worker/ai/conversation/memory.mjs";

const now = new Date("2026-12-22T14:00:00-05:00");
const items = [{flavor:"Chocolate Chip", quantity:7}, {flavor:"Peanut Butter", quantity:14}];
const request = {callId:"test", status:"COMPLETED", items, response:Object.fromEntries(items.map(i=>[i.flavor,{status:"SUFFICIENT"}]))};
const env = {PICKUP_MODE:"live", LOCAL_DEMO:"true", SQUARE_ACCESS_TOKEN:"fake", SQUARE_LOCATION_ID:"store",
  SQUARE_PICKUP_ITEMS: JSON.stringify({"Chocolate Chip:7":"bag1","Peanut Butter:14":"bag2"}),
  TWILIO_SMS_FROM:"+12025550102", TWILIO_ACCOUNT_SID:"test", TWILIO_AUTH_TOKEN:"fake"};
const live = callOptions(env,true,"+12025550101");
const cart = () => ({callId:"test", pendingCart:structuredClone(items)});

test("no links for unsigned live orders, short stock, stale offers or partial batches", async () => {
  assert.equal(callOptions(env,false,"+12025550101").mode,"demo");
  assert.equal(offerPickup({...request,items:items.slice(1)},cart(),now,live),"");
  assert.equal(offerPickup({...request,response:{}},cart(),now,live),"");
  assert.equal(offerPickup(request,cart(),new Date("2026-12-22T19:00:00-05:00"),live),"");
  const c=cart();
  offerPickup(request,c,now,live);
  c.offer.expires=0;
  assert.match((await answerOffer(c,"yes",live)).response,/again/);
  offerPickup(request,Object.assign(c,cart()),now,live);
  assert.equal(await answerOffer(c,"yes but make it 21",live),null);
  assert.equal(await answerOffer(c,"yes",live),null);
});

test("opt in creates one catalog checkout and queues one text with mocks only", async t => {
  const c=cart();
  const calls=[];
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    calls.push(options.body);
    return Response.json(url.includes("squareup")?{payment_link:{url:"https://square.link/u/test"}}:{sid:"SMfake"});
  });
  assert.match(offerPickup(request,c,now,live),/7 Chocolate Chip and 14 Peanut Butter/);
  assert.match((await answerOffer(c,"no",live)).response,/won't text/);
  assert.equal(calls.length,0);
  offerPickup(request,Object.assign(c,cart()),now,live);
  assert.match((await answerOffer(c,"Yes, please.",live)).response,/requested the text/);
  assert.equal(await answerOffer(c,"yes",live),null);
  assert.equal(calls.length,2);
  assert.deepEqual(JSON.parse(calls[0]).order.line_items.map(x=>x.catalog_object_id),["bag1","bag2"]);
  assert.equal(calls[1].get("To"),live.from);
  assert.match(calls[1].get("Body"),/square.link/);
});

test("unclear turns use recent context and offer a human after two clarifications", async t=>{
  const conversation=createConversation();
  const prompts=[];
  t.mock.method(globalThis,"fetch",async (_,options)=>{
    const data=JSON.parse(options.body);
    prompts.push(data.prompt);
    return Response.json({response:data.format?'["UNKNOWN"]':"Did you mean a bag of Snickerdoodles?"});
  });
  const ask=message=>runStructuredAgent(message,{conversation,now});
  await ask("Do you have any sugar cookies?");
  assert.match((await ask("something modest")).response,/Snickerdoodles/);
  await ask("that thing");
  assert.ok(prompts.some(s=>s.includes("something modest") && s.includes("that thing")));
  assert.match((await ask("the usual thing")).response,/speak with someone/);
  assert.match((await ask("yes")).response,/can't connect/);
});

test("12 is not a 14-cookie confirmation or consent to text", async () => {
  const item = {flavor:"Snickerdoodles",quantity:12};
  const c = {...createConversation(),callId:"test",pendingCart:[item],activeTasks:[{intent:"CHECK_INVENTORY",...item}]};
  const demo = callOptions({LOCAL_DEMO:"true", PICKUP_MODE:"live"});
  const question = offerPickup({...request,items:[item],response:{Snickerdoodles:{status:"SUFFICIENT"}}},c,now,demo);
  assert.match(question,/check.*14/i);
  const ask = message => runStructuredAgent(message,{conversation:c,callOptions:demo,now,baseUrl:"http://127.0.0.1:1"});
  assert.match((await ask("okay can you send me a text message")).response,/14/);
  const result = await ask("yes please");
  assert.equal(result.routed.inventoryRequests[0].quantity,14);
  assert.equal(c.offer,undefined);
});

test("general cookie requests and unsolicited SMS questions bypass the model", async t => {
  const spy=t.mock.method(globalThis,"fetch",async()=>{throw Error("unexpected")});
  const conversation=createConversation();
  for(const message of ["I want cookies","you have cookies","I want cookies"]){
    assert.match((await runStructuredAgent(message,{conversation})).response,/flavor/i);
  }
  assert.match((await runStructuredAgent("Could you text me?",{conversation})).response,/can't send/i);
  assert.equal(spy.mock.callCount(),0);
});

test("website SMS needs consent and a verified caller, never Square", async t => {
  const config = {PICKUP_MODE:"website",TWILIO_ACCOUNT_SID:"fake",TWILIO_AUTH_TOKEN:"fake",TWILIO_SMS_FROM:"+12025550102"};
  const from = "+12025550101";
  const options = callOptions(config,true,from);
  const c = cart();
  const spy = t.mock.method(globalThis,"fetch",async () => Response.json({sid:"mock"}));
  assert.equal(callOptions(config,false,from).mode,"off");
  assert.match(offerPickup(request,c,now,options),/website link/);
  await answerOffer(c,"no",options);
  assert.match((await answerOffer(c,"can you text me the link?",options)).response,/website link/);
  assert.equal(spy.mock.callCount(),0);
  assert.match((await answerOffer(c,"yes please",options)).response,/requested/);
  await answerOffer(c,"yes",options);
  assert.equal(spy.mock.callCount(),1);
  const [url, init] = spy.mock.calls[0].arguments;
  assert.equal(new URL(url).hostname,"api.twilio.com");
  assert.equal(init.body.get("To"),from);
  assert.equal(init.body.get("Body"),"Iverson Cookies: https://iversoncookies.com/ Reply STOP to opt out.");
});
