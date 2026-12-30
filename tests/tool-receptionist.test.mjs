import test from "node:test";
import assert from "node:assert/strict";
import { createProvider } from "../worker/ai/providers/provider.mjs";
import { runHybridAgent } from "../worker/ai/hybrid.mjs";
import { createConversation } from "../worker/ai/conversation/memory.mjs";
import { searchMenu } from "../worker/ai/receptionist.mjs";

function session(...plans) {
  const conversation = createConversation();
  const env = { RELAY_AGENT:"tools", LIVE_AI_PROVIDER:"cloudflare", AI:{run:async () => ({response:{labels:plans.shift()}})} };
  return {conversation, send:message=>runHybridAgent(message,{conversation,env,callOptions:{env,mode:"demo",website:true},now:new Date("2026-12-22T14:00:00-05:00")})};
}

test("product lookup distinguishes the Square listing from availability",()=>{
  const catalog={items:[{name:"Birthday Cookie Cake"},{name:"Strawberry Shortcake"}]};
  assert.match(searchMenu("cookie cakes",catalog),/Birthday Cookie Cake/);
  assert.doesNotMatch(searchMenu("cakes",{items:catalog.items.slice(1)}),/Shortcake/);
});

test("tools handle a new product and hours together, then offer a menu by consent",async()=>{
  const {send,conversation}=session([{tool:"searchMenu",query:"cookie cake"},{tool:"getHours",day:"Sunday"}],[{tool:"offerMenu"}]);
  const result=await send("What about cookie cake and when do you close Sunday?");
  assert.match(result.response,/cookie cake/i);
  assert.match(result.response,/6|six/i);
  assert.doesNotMatch(result.response,/classics/i);
  const menu=await send("Could I browse your selection?");
  assert.match(menu.response,/text.*menu/i);
  assert.equal(conversation.offer.channel,"menu");
  assert.ok(!menu.linkSent);
  assert.ok(!(await send("No thanks")).linkSent);
});

test("review provider is isolated from live and never passes caller credentials to xAI",async t=>{
  const env={AI:{},LIVE_AI_PROVIDER:"cloudflare",REVIEW_AI_PROVIDER:"grok",REVIEW_AI_MODEL:"test-model",XAI_API_KEY:"fake"};
  assert.equal(createProvider(env).name,"cloudflare");
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    assert.equal(url,"https://api.x.ai/v1/responses");
    const body=JSON.parse(options.body);
    assert.equal(body.store,false);
    assert.equal(body.model,"test-model");
    return Response.json({output:[{type:"message",content:[{type:"output_text",text:'{"labels":["MENU"]}'}]}]});
  });
  const ai=createProvider(env,{},"review");
  assert.equal(await ai.generate({system:"test",prompt:"test",format:{type:"array",items:{type:"string"}}}),'["MENU"]');
});

test("a specific unknown product leads to an actionable transfer offer",async()=>{
  const {send,conversation}=session([{tool:"searchMenu",query:"lemon bars"}]);
  const result=await send("Do you sell lemon bars?");
  assert.match(result.response,/speak with someone/i);
  assert.equal(conversation.offer.kind,"agent");
  assert.ok((await send("yes")).transfer);
});

test("invented actions, extra fields and unsupported product names are rejected",async()=>{
  const {planTools}=await import("../worker/ai/receptionist.mjs");
  for(const item of [{tool:"sendSMS"},{tool:"requestHuman"},{tool:"getHours",number:"123"},{tool:"searchMenu",query:"made up item"}]){
    await assert.rejects(planTools("Are you open?",createConversation(),{generate:async()=>JSON.stringify([item])}));
  }
});

test("an accepted menu offer sends one menu link without checkout or live network",async t=>{
  let count=0;
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    count++;
    assert.match(options.body.get("Body"),/menu: https:.*#shop/);
    return Response.json({sid:"SM1",status:"queued"},{status:201});
  });
  const env={RELAY_AGENT:"tools",AI:{run:async()=>({response:{labels:[{tool:"offerMenu"}]}})}};
  const opts={conversation:createConversation(),env,callOptions:{env,mode:"live",website:true,from:"+12025550100"}};
  await runHybridAgent("Can I see your menu?",opts);
  assert.equal(count,0);
  const result=await runHybridAgent("Yes please",opts);
  assert.equal(count,1);
  assert.equal(result.linkSent,true);
  assert.match(result.response,/menu link/);
});

test("tools remember a corrected quantity and suppress unrequested flavor and safety guesses",async()=>{
  const {send}=session([{tool:"checkInventory",flavor:"Snickerdoodles",quantity:7}],
    [{tool:"checkInventory",flavor:"Snickerdoodles",quantity:14}]);
  await send("Can I get seven sugar cookies?");
  await send("Actually make that fourteen");
  assert.match((await send("Read my order back")).response,/14 Snickerdoodles/);
  const {planTools}=await import("../worker/ai/receptionist.mjs");
  const ai={generate:async()=>JSON.stringify([{tool:"checkInventory",flavor:"Peanut Butter"}])};
  await assert.rejects(planTools("How about choco?",createConversation(),ai));
  assert.equal(await planTools("I have a peanut allergy",createConversation(),ai),null);
});

test("bad plans fall back to the existing rules",async()=>{
  const {send}=session([{tool:"chargeCard"}]);
  const reply=await send("What time do you close today?");
  assert.match(reply.response,/8|eight/);
  assert.ok(!reply.linkSent && !reply.transfer);
});

test("independent model settings and aborted requests never invoke the backup",async t=>{
  const env={LIVE_AI_PROVIDER:"grok",LIVE_AI_FALLBACK_PROVIDER:"cloudflare",XAI_API_KEY:"fake",
    AI:{run:async()=>assert.fail("Fallback after abort")}};
  const signal=AbortSignal.abort();
  t.mock.method(globalThis,"fetch",async()=>{throw signal.reason;});
  await assert.rejects(createProvider(env).generate({prompt:"test",signal}));
});

for(const name of ["openai","gemini","ollama"]) {
  test(name+" normalizes structured output",async t=>{
    const env={LIVE_AI_PROVIDER:name,LIVE_AI_MODEL:"test",GEMINI_API_KEY:"fake",OPENAI_API_KEY:"fake"};
    t.mock.method(globalThis,"fetch",async()=>{
      const text='{"labels":["MENU"]}';
      return Response.json({output:[{type:"message",content:[{type:"output_text",text}]}],choices:[{message:{content:text}}],response:'["MENU"]'});
    });
    assert.equal(await createProvider(env).generate({prompt:"test",format:{type:"array",items:{type:"string"}}}),'["MENU"]');
  });
}
