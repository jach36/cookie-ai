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
  assert.equal((await (await request("/api/conversations/examples")).json()).length,1);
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
  const query="Do you deliver gift boxes?";
  const other={AI:{run:async()=>({data:[Array.from({length:384},(_,i)=>i===2?1:0)]})}};
  assert.equal(await retrieveHint(db,other,query),"");
  assert.equal(await retrieveHint(db,{AI:{run:async()=>{throw Error()}}},query),"");
  call.id="CA2";
  result.intent="FAQ_shipping";
  await run();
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
