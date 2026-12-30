import test from "node:test";
import assert from "node:assert/strict";
import { route } from "../worker/phone.mjs";
import { runHybridAgent } from "../worker/ai/hybrid.mjs";
import { createConversation } from "../worker/ai/conversation/memory.mjs";
import { routeIntents } from "../worker/ai/actions/router.mjs";
import { executeTools } from "../worker/ai/actions/executor.mjs";
import { generateConversationResponse } from "../worker/ai/conversation/response.mjs";
import { counterPausedReply } from "../worker/inventory/live-counter.mjs";
import { readTool, requestStaff } from "../worker/ai/native/tools.mjs";

const now=new Date("2026-12-22T14:00:00-05:00");
const env={LIVE_COUNTER_ENABLED:"false"};
const stock={intent:"CHECK_INVENTORY",flavor:"Chocolate Chip",quantity:14};

test("default and explicit on route to staff again",()=>{
  for(const value of [undefined,"true"]){
    assert.equal(routeIntents({intents:[stock]},{LIVE_COUNTER_ENABLED:value}).actions[0].type,"CHECK_STOCK");
  }
});

test("paused counter skips cache, staff and checkout in hybrid Relay",async()=>{
  let queries=0;
  const db={prepare(){queries++;throw Error("unexpected database query");}};
  const conversation={...createConversation(),callId:"test"};
  const result=await runHybridAgent("14 chocolate chip cookies.",{conversation,now,db,callOptions:{env}});
  assert.equal(result.response,counterPausedReply);
  assert.equal(queries,0);
  assert.equal(result.executed.results.some(r=>r.requestId),false);
  assert.equal(conversation.offer,undefined);
  assert.equal((await readTool({name:"checkInventory",args:stock},{now,db,env})).fact,counterPausedReply);
  await assert.rejects(requestStaff({now,db,env,callId:"test"},[stock]),/No pending/);
  assert.equal(queries,0);
});

test("paused mixed request answers pricing and skips inventory follow-up questions",async()=>{
  const plan=routeIntents({intents:[stock,{intent:"CHECK_INVENTORY"},{intent:"PRICING",dollarAmount:20}]},env);
  assert.deepEqual(plan.clarifications,[]);
  assert.deepEqual(plan.inventoryRequests,[]);
  const reply=generateConversationResponse(await executeTools(plan,now));
  assert.match(reply,/28/);
  assert.equal(reply.split(counterPausedReply).length,2);
});

test("staff see paused with no cards and cannot submit while paused",async()=>{
  const request=method=>new Request("http://localhost/counter",{method,headers:{origin:"http://localhost","content-type":"application/json"}});
  for(const method of ["GET","POST"]){
    const response=await route(request(method),{...env,LOCAL_DEMO:"true"});
    assert.equal(response.status,method==="GET"?200:503);
    assert.equal(response.headers.get("X-Counter-Status"),"paused");
    assert.deepEqual(await response.json(),[]);
  }
  assert.equal((await route(request("GET"),env)).status,404);
});
