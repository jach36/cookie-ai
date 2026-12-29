import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dialogues } from "../worker/ai/benchmark-dialogues.mjs";
import { createConversation } from "../worker/ai/conversation/memory.mjs";
import { runHybridAgent, chooseRoute } from "../worker/ai/hybrid.mjs";

const now=new Date("2026-12-22T14:00:00-05:00");
const action=(intent,values={})=>({intent,flavor:"",quantity:0,dollarAmount:0,day:"",...values});
function harness(plans){
  const conversation=createConversation(),inputs=[];
  const env={AI_PROVIDER:"cloudflare",AI:{async run(name,input){
    inputs.push(input);
    return {response:{labels:plans.shift()}};
  }}};
  const ask=message=>runHybridAgent(message,{now,conversation,env,callOptions:{transfer:"secret"}});
  return {ask,conversation,inputs};
}

test("fresh set has 100 dialogues, no duplicate or prior turns",()=>{
  const lines=readFileSync(new URL("../benchmarks/hybrid/unseen.txt",import.meta.url),"utf8").trim().split(/\r?\n/).filter(l=>!l.startsWith("#"));
  const normalize=s=>s.toLowerCase().replace(/[^a-z0-9]/g,"");
  const prior=new Set(dialogues.flat().map(t=>normalize(t.message)));
  const turns=lines.flatMap(l=>l.split("|").filter((_,i)=>i%2)).map(normalize);
  assert.equal(lines.length,100);
  assert.equal(turns.length,210);
  assert.equal(new Set(turns).size,210);
  assert.ok(turns.every(t=>t && !prior.has(t)));
});

test("fast inventory seeds an isolated draft for model edits and recap",async()=>{
  const {ask,inputs,conversation}=harness([[action("CHECK_INVENTORY",{flavor:"Snickerdoodles",quantity:14})],[action("RECAP")]]);
  assert.equal((await ask("Do you have 7 sugar cookies?")).path,"structured");
  assert.equal(inputs.length,0);
  assert.equal((await ask("Double that please")).path,"reference");
  assert.equal(conversation.draft[0].quantity,14);
  assert.match((await ask("Read that back")).response,/14 Snickerdoodles/);
  assert.equal(inputs.length,2);
  assert.doesNotMatch(JSON.stringify(inputs),/secret/);
  assert.equal(chooseRoute("What time do you close?",conversation),"structured");
});

test("rejected transfer plan leaves a single turn in history",async()=>{
  const {ask,conversation}=harness([[action("TRANSFER")]]);
  await ask("Do you have 7 sugar cookies?");
  const result=await ask("Actually make that fourteen");
  assert.equal(result.path,"fallback");
  assert.equal(conversation.history.length,2);
  assert.equal(conversation.draft[0].quantity,14);
});

test("aborted turn cannot commit the trial state",async()=>{
  const conversation=createConversation();
  const before=structuredClone(conversation);
  await assert.rejects(runHybridAgent("What time do you close?",{now,conversation,signal:AbortSignal.abort()}));
  assert.deepEqual(conversation,before);
});

