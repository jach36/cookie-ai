import { retrieveHint } from "../worker/training/rag.mjs";
import { interpretTasks } from "../worker/ai/intent/tasks.mjs";
import { finishGatherCall } from "../worker/voice/gather.mjs";
import { handleTraining } from "../worker/training/api.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { captureConversation, listConversations, getConversation, labelConversation, exportTestCases } from "../worker/training/capture.mjs";
import { trainingExamples } from "../worker/training/review.mjs";
import { cleanupVoiceSession, createVoiceSession } from "../worker/voice/session.mjs";

function setup() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync("drizzle/0005_call_training_loop.sql","utf8"));
  sql.exec(readFileSync("drizzle/0000_shiny_dormammu.sql","utf8"));
  sql.exec(readFileSync("drizzle/0006_intent_examples.sql","utf8"));
  sql.exec(readFileSync("drizzle/0007_review_requests.sql","utf8"));
  const db = {prepare:q=>({all:()=>({results:sql.prepare(q).all()}),bind:(...args)=>({
    run:()=>({meta:sql.prepare(q).run(...args)}),
    first:()=>sql.prepare(q).get(...args),
    all:()=>({results:sql.prepare(q).all(...args)})
  })})};
  const jobs=[], prompts=[];
  const ctx={waitUntil:p=>jobs.push(p)};
  const result={verdict:"good",turn:0,intent:"BUSINESS_HOURS",confidence:0.97,tag:"none"};
  const env={POST_CALL_REVIEW:"true",AI:{run:async (_,input)=>{
    if(input.text) return {data:[Array.from({length:384},(_,i)=>i===0?1:0)]};
    prompts.push(input.messages[1].content);
    return {response:{labels:[result]}};
  }}};
  const call={id:"CA1",channel:"voice",caller:"+12025550123",flags:{resolved:true},transcript:[
    {role:"caller",text:"When are you closing today?"},{role:"cookie",text:"At eight."},
    {role:"caller",text:"Thanks!"},{role:"cookie",text:"Of course!"}
  ]};
  const run=async()=>{await captureConversation(db,call,ctx,env); await Promise.all(jobs);};
  return {db,env,call,ctx,jobs,prompts,result,run};
}

test("relay cleanup schedules a single review and staff can override the training queue",async()=>{
  const {db,env,call,ctx,jobs,prompts,run}=setup();
  const session=Object.assign(createVoiceSession(),{env,ctx,callSid:call.id,capture:call});
  await cleanupVoiceSession(session,db);
  await Promise.all(jobs);
  assert.equal(prompts.length,1);
  assert.doesNotMatch(prompts[0],/12025550123/);
  assert.deepEqual(await trainingExamples(db),[]);
  await labelConversation(db,call.id,{label:"good",approveIntent:true},env);
  assert.deepEqual(await trainingExamples(db),[{input:call.transcript[0].text,intent:"BUSINESS_HOURS"}]);
  await labelConversation(db,call.id,{label:"bad",expectedResponse:"Try again"});
  await run();
  assert.equal(prompts.length,1);
  assert.deepEqual(await trainingExamples(db),[]);
  assert.equal((await getConversation(db,call.id)).label,"bad");
});
test("AI failures target the actual failed turn, not a closing thank you",async()=>{
  const {db,call,run,result}=setup();
  Object.assign(result,{verdict:"bad",tag:"misunderstood"});
  await run();
  assert.equal((await exportTestCases(db))[0].input,call.transcript[0].text);
  assert.deepEqual(await trainingExamples(db),[]);
  await labelConversation(db,call.id,{label:"good"});
  assert.deepEqual(await exportTestCases(db),[]);
});
test("uncertainty, invalid output, private details and provider failure stay out of training",async()=>{
  for(const mode of ["confidence","invalid","private","timeout","negative"]){
    const {db,call,run,result,prompts,env}=setup();
    if(mode==="confidence") result.confidence=0.55;
    if(mode==="invalid") result.turn=1;
    if(mode==="private") call.transcript[0].text+=" Email me at test@example.com or 202-555-0123";
    if(mode==="timeout") env.AI.run=async()=>{throw Error("timeout")};
    if(mode==="negative") call.flags.frustrated=true;
    await run();
    assert.doesNotMatch(prompts.join(""),/test@example|202-555/);
    assert.equal((await getConversation(db,call.id)).flags.aiReview.stage,"review");
    assert.deepEqual(await trainingExamples(db),[]);
  }
});
test("signed Gather completion handler uses the latest saved step and staff can filter its stage",async()=>{
  const {db,call,ctx,env,jobs,prompts}=setup();
  await db.prepare("INSERT INTO checks (id,payload,expires,result) VALUES (?,?,?,?)")
    .bind("step",JSON.stringify({callId:call.id,capture:call}),Date.now()+90000,"gather").run();
  await finishGatherCall(db,call.id,ctx,env);
  await Promise.all(jobs);
  assert.equal(prompts.length,1);
  const headers={"oai-authenticated-user-email":"staff@example.com","oai-authenticated-user-id":"u1"};
  const request=(path,h=headers)=>handleTraining(new Request("https://example.org"+path,{headers:h}),{OWNER_EMAIL:"staff@example.com"},db);
  assert.equal((await request("/api/conversations/examples",{})).status,404);
  assert.equal((await (await request("/api/conversations/examples")).json()).length,0);
  assert.match(await (await request("/training?stage=training")).text(),/When are you closing today/);
  assert.doesNotMatch(await (await request("/training?stage=review")).text(),/When are you closing today/);
});

test("no speech, SMS and disabled review spend no AI requests",async()=>{
  for(const mode of ["empty","sms","disabled"]){
    const {env,call,run,prompts}=setup();
    if(mode==="empty") call.transcript=[];
    if(mode==="sms") call.channel="sms";
    if(mode==="disabled") env.POST_CALL_REVIEW="false";
    await run();
    assert.equal(prompts.length,0);
  }
});

test("a slow review does not delay call cleanup or overwrite a concurrent correction",async()=>{
  const {db,env,call,ctx,jobs,result}=setup();
  const gate=Promise.withResolvers();
  env.AI.run=()=>gate.promise;
  await captureConversation(db,call,ctx,env);
  assert.equal((await getConversation(db,call.id)).outcome,"answered");
  await labelConversation(db,call.id,{label:"bad",failureTag:"wrong_answer",expectedResponse:"Check holiday hours."});
  gate.resolve({response:{labels:[result]}});
  await Promise.all(jobs);
  assert.deepEqual(await trainingExamples(db),[]);
  assert.equal((await exportTestCases(db))[0].expected,"Check holiday hours.");
});

test("post-call indexing influences only fallback classification and staff rejection removes the hint",async()=>{
  const {db,env,call,run}=setup();
  const message="When do y'all call it a night?";
  assert.equal(await retrieveHint(db,env,message),"");
  await run();
  assert.equal(await retrieveHint(db,env,message),"");
  assert.equal((await getConversation(db,call.id)).flags.aiReview.retrieval,"pending");
  await labelConversation(db,call.id,{label:"good",approveIntent:true},env);
  assert.equal((await getConversation(db,call.id)).flags.aiReview.retrieval,"indexed");
  const hint=await retrieveHint(db,env,message);
  assert.match(hint,/BUSINESS_HOURS/);
  assert.doesNotMatch(hint,/When are you closing|At eight/);
  let count=0, system;
  const ai={name:"cloudflare",retrieveHint:async text=>{count++;return retrieveHint(db,env,text)},
    generate:async input=>{system=input.system;return '["BUSINESS_HOURS"]'}};
  await interpretTasks("What time do you close?",null,null,{},null,ai);
  assert.equal(count,0);
  await interpretTasks(message,null,null,{},null,ai);
  assert.equal(count,1);
  assert.ok(system.startsWith(hint));
  await labelConversation(db,call.id,{label:"bad"});
  assert.equal(await retrieveHint(db,env,message),"");
});

test("unrelated vectors, conflicting matches and embedding outages leave the classifier alone",async()=>{
  const {db,env,run,result,call}=setup();
  await run();
  await labelConversation(db,call.id,{label:"good",approveIntent:true},env);
  const query="Do you deliver gift boxes?";
  const other={AI:{run:async()=>({data:[Array.from({length:384},(_,i)=>i===2?1:0)]})}};
  assert.equal(await retrieveHint(db,other,query),"");
  assert.equal(await retrieveHint(db,{AI:{run:async()=>{throw Error()}}},query),"");
  call.id="CA2";
  result.intent="FAQ_shipping";
  await run();
  await labelConversation(db,call.id,{label:"good",approveIntent:true},env);
  assert.equal(await retrieveHint(db,env,query),"");
});

test("manual review saves transcripts without classification or indexing and respects staff labels",async()=>{
  for(const flag of [undefined,"false"]){
    const {env,db,call,run}=setup();
    if(flag===undefined) delete env.POST_CALL_REVIEW;
    else env.POST_CALL_REVIEW=flag;
    env.AI_PROVIDER="cloudflare";
    let calls=0;
    env.AI.run=async()=>{calls++;throw Error("Unexpected AI request");};
    await run();
    assert.equal(calls,0);
    const queue=await listConversations(db,{stage:"review"});
    assert.deepEqual(queue.map(r=>r.id),[call.id]);
    assert.equal(queue[0].transcript[0].text,call.transcript[0].text);
    assert.equal(queue[0].flags.aiReview,undefined);
    await labelConversation(db,call.id,{label:"good"});
    assert.deepEqual(await listConversations(db,{stage:"review"}),[]);
    assert.equal((await listConversations(db,{stage:"staff"}))[0].id,call.id);
  }
});

test("Grok reviews one call, staff sees escaped proposal and approval feeds the live planner",async t=>{
  const {db,call,env,run,result}=setup();
  Object.assign(env,{OWNER_EMAIL:"staff@example.com",REVIEW_AI_PROVIDER:"grok",XAI_API_KEY:"fake",RELAY_AGENT:"tools"});
  let requests=0;
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    requests++;
    assert.equal(url,"https://api.x.ai/v1/responses");
    assert.ok(!options.body.includes(call.caller));
    const text=JSON.stringify({labels:[{...result,lesson:"<script>unsafe</script>",suggestedReply:"I close at eight.",scenario:"How late can I visit?"}]});
    return Response.json({output:[{type:"message",content:[{type:"output_text",text}]}]});
  });
  await run();
  await run();
  assert.equal(requests,1);
  const headers={"oai-authenticated-user-email":"staff@example.com","oai-authenticated-user-id":"u1",origin:"https://example.org"};
  const request=(path,body)=>handleTraining(new Request(headers.origin+path,{headers,...(body && {method:"POST",body:JSON.stringify(body)})}),env,db);
  const page=await (await request("/training")).text();
  assert.match(page,/&lt;script&gt;unsafe/);
  assert.doesNotMatch(page,/<script>unsafe/);
  assert.equal((await request("/api/conversations/CA1/label",{label:"good",approveIntent:true})).status,200);
  const [stats]=await (await request("/api/conversations/metrics")).json();
  assert.equal(stats.provider,"grok");
  assert.equal(stats.goodCallRecall,1);
  assert.equal(stats.badCallRecall,null);
  const {runHybridAgent}=await import("../worker/ai/hybrid.mjs");
  const embed=env.AI.run;
  let system;
  env.AI.run=async (model,input)=>{
    if(input.text) return embed(model,input);
    system=input.messages[0].content;
    return {response:{labels:[{tool:"getHours"}]}};
  };
  const reply=await runHybridAgent("When are you calling it a night?",{env,db,now:new Date("2026-12-22T14:00:00-05:00")});
  assert.equal(reply.path,"tools");
  assert.match(system,/similar previously resolved request matched BUSINESS_HOURS/);
  assert.doesNotMatch(system,/unsafe|At eight/);
  assert.equal(requests,1);
});

test("a failing Grok review uses only the configured fallback and keeps suggestions separate from truth",async t=>{
  const {env,result,db,run}=setup();
  Object.assign(env,{REVIEW_AI_PROVIDER:"grok",XAI_API_KEY:"fake",REVIEW_AI_FALLBACK_PROVIDER:"cloudflare"});
  Object.assign(result,{verdict:"bad",tag:"wrong_answer",suggestedReply:"Try again",scenario:"Are you open now?"});
  t.mock.method(globalThis,"fetch",async()=>new Response("",{status:503}));
  await run();
  const [item]=await exportTestCases(db);
  assert.equal(item.expected,null);
  assert.equal(item.proposedScenario,result.scenario);
  assert.equal(item.suggestedReply,result.suggestedReply);
  assert.equal((await getConversation(db,"CA1")).flags.aiReview.provider,"cloudflare");
  assert.equal(await labelConversation(db,"CA1",{label:"good",approveIntent:true},env),false);
});

const routine={
  REVIEW_AI_PROVIDER:"grok-bot",REVIEW_WEBHOOK_ENABLED:"true",
  REVIEW_WEBHOOK_URL:"https://api2.cursor.sh/automations/webhook/11111111-1111-4111-9111-111111111111",
  REVIEW_WEBHOOK_SECRET:"test-only"
};

test("a saved voice call triggers one masked bot review, never automatic approval",async t=>{
  const {db,env,call,run,prompts}=setup();
  Object.assign(env,routine);
  call.transcript[0].text+=" test@example.com (202) 555-0100 https://example.org/private";
  const sent=t.mock.method(globalThis,"fetch",async()=>new Response("accepted"));
  await run();
  await run();
  assert.equal(sent.mock.callCount(),1);
  const [url,options]=sent.mock.calls[0].arguments;
  assert.equal(url,routine.REVIEW_WEBHOOK_URL);
  assert.equal(options.headers.Authorization,"Bearer test-only");
  assert.equal(options.redirect,"manual");
  assert.doesNotMatch(JSON.stringify(JSON.parse(options.body).turns),/example|555|CA1|test-only/);
  assert.doesNotMatch(options.body,/test-only|CA1/);
  const payload=JSON.parse(options.body);
  assert.deepEqual(payload.turns.map(t=>t.speaker),["customer","cookie","customer","cookie"]);
  assert.match(payload.turns[0].text,/When are you closing/);
  const review=(await getConversation(db,call.id)).flags.aiReview;
  assert.equal(review.delivery,"accepted");
  assert.equal(review.reviewId,payload.conversationId);
  assert.equal(review.stage,"review");
  assert.equal(prompts.length,0);
  assert.deepEqual(await trainingExamples(db),[]);
});

test("routine is opt-in and cannot forward secrets to an unrelated host",async t=>{
  const sent=t.mock.method(globalThis,"fetch",async()=>new Response());
  for(const change of [{REVIEW_WEBHOOK_ENABLED:"false"},{REVIEW_WEBHOOK_SECRET:""},
    {REVIEW_WEBHOOK_URL:"https://api2.cursor.sh.invalid/automations/webhook/123"},
    {POST_CALL_REVIEW:"false"},{channel:"sms"},{empty:true}]){
    const {env,call,run,prompts}=setup();
    Object.assign(env,routine,change);
    if(change.channel) call.channel=change.channel;
    if(change.empty) call.transcript=[];
    await run();
    assert.equal(prompts.length,0);
  }
  assert.equal(sent.mock.callCount(),0);
});

test("routine failures stay in the manual queue without storing upstream errors",async t=>{
  const {db,env,call,run}=setup();
  Object.assign(env,routine);
  t.mock.method(globalThis,"fetch",async()=>new Response("private error",{status:401}));
  await run();
  const review=(await getConversation(db,call.id)).flags.aiReview;
  assert.equal(review.delivery,"failed");
  assert.equal(review.stage,"review");
  assert.doesNotMatch(JSON.stringify(review),/private error/);
});

test("Grok delivery rejects redirects without following them",async t=>{
  const {db,env,call,run}=setup();
  Object.assign(env,routine);
  const sent=t.mock.method(globalThis,"fetch",async()=>Response.redirect("https://example.org/",307));
  await run();
  assert.equal(sent.mock.callCount(),1);
  assert.equal(sent.mock.calls[0].arguments[1].redirect,"manual");
  const review=(await getConversation(db,call.id)).flags.aiReview;
  assert.equal(review.delivery,"failed");
  assert.equal(review.reason,"Routine HTTP 307");
});
