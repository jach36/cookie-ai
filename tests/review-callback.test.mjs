import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import { handleReviewCallback } from "../worker/training/review-callback.mjs";
import { handleTraining } from "../worker/training/api.mjs";
import { approvedGuidance } from "../worker/training/decisions.mjs";
import { captureConversation } from "../worker/training/capture.mjs";
import example from "./review-example.json" with {type:"json"};

test("signed bot delivery, approval, revocation, revision and deletion",async t=>{
  const sql=new DatabaseSync(":memory:");
  for(const file of ["0005_call_training_loop","0007_review_requests","0008_call_reviews","0009_bakery_knowledge"])
    sql.exec(readFileSync("drizzle/"+file+".sql","utf8"));
  const db={prepare:q=>({all:()=>({results:sql.prepare(q).all()}),bind:(...args)=>({
    run:()=>({meta:sql.prepare(q).run(...args)}),first:()=>sql.prepare(q).get(...args),all:()=>({results:sql.prepare(q).all(...args)})
  })}),batch:statements=>{
    sql.exec("BEGIN");
    try {statements.forEach(s=>s.run());sql.exec("COMMIT");} catch(e){sql.exec("ROLLBACK");throw e;}
  }};
  const origin="https://example.org";
  const env={OWNER_EMAIL:"staff@example.com",REVIEW_CALLBACK_ENABLED:"true",REVIEW_CALLBACK_SECRET:"test-secret",
    REVIEW_AI_PROVIDER:"grok-bot",POST_CALL_REVIEW:"true",REVIEW_WEBHOOK_ENABLED:"true",REVIEW_WEBHOOK_SECRET:"sender",
    REVIEW_WEBHOOK_URL:"https://api2.cursor.sh/automations/webhook/11111111-1111-4111-9111-111111111111"};
  const send=async(payload,age=0,tamper=false)=>{
    const timestamp=String(Math.floor(Date.now()/1000)-age),body=JSON.stringify(payload);
    const signature=createHmac("sha256",env.REVIEW_CALLBACK_SECRET).update(timestamp+"."+body).digest("hex");
    const req=new Request(origin+"/api/reviews",{method:"POST",body:body+(tamper?" ":""),headers:{"Content-Type":"application/json",
      "X-Review-Timestamp":timestamp,"X-Review-Signature":"sha256="+signature}});
    return (await handleReviewCallback(req,env,db)).status;
  };
  assert.equal(await send(example,301),401);
  assert.equal(await send(example,0,true),401);
  assert.equal(await send({...example,status:"approved"}),422);
  assert.equal(await send(example),404);
  let payload,first;
  t.mock.method(globalThis,"fetch",async(_,options)=>{
    payload={...example,reviewId:crypto.randomUUID(),conversationId:JSON.parse(options.body).conversationId};
    first=await send(payload);
    return new Response("ok");
  });
  await captureConversation(db,{id:"private",channel:"voice",transcript:[{role:"caller",text:"Do you sell cakes?"}]},null,env);
  assert.equal(first,201);
  assert.equal(sql.prepare("SELECT status FROM review_requests").get().status,"completed");
  assert.equal(await send(payload),200);
  assert.equal(await send({...payload,verdict:"pass"}),409);
  const staff=async(body,path="",auth=true)=>handleTraining(new Request(origin+"/training/reviews"+path,{
    headers:auth?{origin,"oai-authenticated-user-email":env.OWNER_EMAIL,"oai-authenticated-user-id":"u1"}:{},
    ...(body && {method:"POST",body:new URLSearchParams(body)})
  }),env,db);
  assert.equal((await staff(null,"",false)).status,404);
  const html=await (await staff()).text();
  assert.match(html,/Natural conversation/);
  assert.match(html,/Lessons for Cookie/);
  assert.match(html,/Practice calls/);
  assert.doesNotMatch(html,/<pre>|"turnIndex":/);
  const {id}=sql.prepare("SELECT id FROM call_reviews").get();
  const lesson=sql.prepare("SELECT * FROM review_lessons").get();
  const query=lesson.situation;
  assert.equal((await staff({id:lesson.id,kind:"lessons",status:"approved",guidance:"Check the catalog."})).status,303);
  assert.deepEqual(await approvedGuidance(db,query),[]);
  assert.equal((await staff({id,kind:"review",status:"approved"})).status,303);
  assert.deepEqual(await approvedGuidance(db,query),["Check the catalog."]);
  const regression=sql.prepare("SELECT id FROM review_regression_tests").get();
  await staff({...regression,kind:"regressionTests",status:"approved"});
  assert.equal((await (await staff(null,"?export=1")).json()).length,1);
  await staff({id,kind:"review",status:"rejected"});
  assert.deepEqual(await approvedGuidance(db,query),[]);
  assert.equal(await send({...payload,reviewId:"second",revision:2}),201);
  env.REVIEW_SAMPLE_ENABLED="true";
  env.REVIEW_WEBHOOK_ENABLED="false";
  env.POST_CALL_REVIEW="false";
  const sample=await (await staff({kind:"sample"})).json();
  assert.equal(sample.status,"completed");
  assert.equal(sample.id,payload.conversationId);
  sql.exec("DELETE FROM conversations");
  for(const table of ["review_requests","call_reviews","review_lessons","review_issues","review_regression_tests","review_suggested_responses"])
    assert.equal(sql.prepare("SELECT count(*) n FROM "+table).get().n,0);
});
