import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { handleTraining } from "../worker/training/api.mjs";
import { captureConversation } from "../worker/training/capture.mjs";
import { runHybridAgent } from "../worker/ai/hybrid.mjs";
import { bakeryAnswer } from "../worker/training/bakery-knowledge.mjs";
import { sendForReview } from "../worker/training/review-webhook.mjs";
import example from "./review-example.json" with {type:"json"};

const origin="https://example.org", path="/training/reviews?tab=knowledge";
const question="Do you sell cookie cakes?", answer="Yes, I can help with a cookie cake.";
async function setup(t) {
  const sql=new DatabaseSync(":memory:");
  t.after(()=>sql.close());
  for(const file of ["0005_call_training_loop","0007_review_requests","0008_call_reviews","0009_bakery_knowledge"])
    sql.exec(readFileSync("drizzle/"+file+".sql","utf8"));
  const db={prepare:q=>{
    const stmt=sql.prepare(q);
    const bind=(...args)=>({run:()=>({meta:stmt.run(...args)}),first:()=>stmt.get(...args),all:()=>({results:stmt.all(...args)})});
    return {...bind(),bind};
  }};
  const env={OWNER_EMAIL:"staff@example.com"};
  const request=(body,url=path,email=env.OWNER_EMAIL,from=origin)=>handleTraining(new Request(origin+url,{
    headers:{origin:from,"oai-authenticated-user-id":"test","oai-authenticated-user-email":email},
    ...(body?{method:"POST",body:new URLSearchParams(body)}:{})
  }),env,db);
  const call={id:"call",channel:"voice",transcript:[{role:"caller",text:question}]};
  await captureConversation(db,call);
  sql.prepare(`INSERT INTO call_reviews(id,conversation_id,review_id,schema_version,payload_hash,payload_json,
    reviewer_provider,reviewer_model,reviewer_version,verdict,confidence,scores_json,requests_json,
    missing_knowledge_json,reviewed_at,received_at) VALUES ('r','call','review','1','hash',?,'test','test','1','fail',1,'{}','[]','[]',1,1)`).run(JSON.stringify(example));
  return {db,request,sql,call};
}

test("review question can be skipped, restored and answered independently of review approval",async t=>{
  const {db,request,sql,call}=await setup(t);
  const review=async()=> (await request(null,"/training/reviews")).text();
  const post=action=>request({action,review:"r",idx:0,question:"fake",answer});
  assert.ok((await review()).includes(example.issues.find(issue=>issue.ownerQuestion).ownerQuestion));
  assert.match(await review(),/Save &amp; Teach Cookie/);
  assert.equal((await post("skip")).status,303);
  assert.match(await review(),/Answer now/);
  assert.equal(await bakeryAnswer(db,question),null);
  assert.equal((await post("restore")).status,303);
  assert.doesNotMatch(await review(),/Answer now/);
  assert.equal((await post("save")).status,303);
  assert.match(await review(),/Saved in Knowledge Base/);
  assert.equal((await post("save")).status,409);
  assert.equal(sql.prepare("SELECT status FROM call_reviews").get().status,"pending_approval");
  assert.equal((await runHybridAgent(question,{db})).response,answer);
  const AI={run:async()=>({response:"1"})};
  assert.equal((await runHybridAgent("Can I get a cookie cake?",{db,env:{AI}})).response,answer);
  let payload;
  t.mock.method(globalThis,"fetch",async(_,options)=>{payload=JSON.parse(options.body);return new Response("ok");});
  await sendForReview({POST_CALL_REVIEW:"true",REVIEW_WEBHOOK_ENABLED:"true",REVIEW_WEBHOOK_SECRET:"dummy",
    REVIEW_WEBHOOK_URL:"https://api2.cursor.sh/automations/webhook/11111111-1111-4111-9111-111111111111"},{...call,turnCount:1,outcome:"answered"},db);
  assert.deepEqual(payload.verifiedBakeryFacts,[{question,answer}]);
  sql.exec("DELETE FROM conversations");
  assert.equal(await bakeryAnswer(db,question),answer);
});

test("staff can add, edit and remove public facts with stale edit protection",async t=>{
  const {request,sql,db}=await setup(t);
  const body={action:"save",question,answer};
  assert.equal((await request(null,path,"unknown@example.com")).status,404);
  assert.equal((await request(body,path,"unknown@example.com")).status,404);
  assert.equal((await request(body,path,undefined,"https://elsewhere.example")).status,403);
  for(const invalid of [" ","person@example.org","555-123-4567","x".repeat(501)])
    assert.equal((await request({...body,answer:invalid})).status,400);
  assert.equal((await request(body)).status,303);
  assert.equal((await request({...body,question:"do you sell cookie cakes"})).status,409);
  const revision=()=>sql.prepare("SELECT revision FROM bakery_knowledge").get().revision;
  const old=revision();
  const edit={...body,revision:old,answer:"No. <script>test</script>"};
  assert.equal((await request(edit)).status,303);
  assert.match(await (await request()).text(),/&lt;script&gt;/);
  assert.equal(await bakeryAnswer(db,question),edit.answer);
  assert.equal((await request(edit)).status,409);
  assert.equal((await request({...body,revision:revision(),action:"remove"})).status,303);
  assert.equal(await bakeryAnswer(db,question),null);
});

test("unverified matches, safety and operational queries never use a guessed answer",async t=>{
  const {request,db}=await setup(t);
  await request({action:"save",question,answer});
  for(const text of ["Can I get a cookie cake?","Do you deliver cakes?"])
    for(const output of ["0","9","invented answer"])
      assert.equal(await bakeryAnswer(db,text,{generate:async()=>output}),null);
  for(const text of ["Do you have 14 cakes?", "Is the cake gluten free?","Are cakes in stock?","How much is a cake?","Can I talk to the manager about cakes?"])
    assert.equal(await bakeryAnswer(db,text,{generate:async()=>"1"}),null);
});

test("review dashboard stays readable before migration 0009",async t=>{
  const {sql,request}=await setup(t);
  sql.exec("DROP TABLE skipped_questions; DROP TABLE bakery_knowledge");
  assert.equal((await request()).status,503);
  const html=await (await request(null,"/training/reviews")).text();
  assert.ok(html.includes(question));
  assert.doesNotMatch(html,/Teach Cookie/);
});
