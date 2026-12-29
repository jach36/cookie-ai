import test from "node:test";
import assert from "node:assert/strict";
import { cases, clean } from "../worker/ai/benchmark-cases.mjs";
import { dialogues } from "../worker/ai/benchmark-dialogues.mjs";
import { createConversation } from "../worker/ai/conversation/memory.mjs";
import { decodePlan, runLlmFirstAgent } from "../worker/ai/llm-first.mjs";
const now=new Date("2026-12-22T14:00:00-05:00");
const action=(intent,values={})=>({intent,flavor:"",quantity:0,dollarAmount:0,day:"",...values});

test("all original messages and exact labels survive the two-turn conversion",()=>{
  assert.equal(cases.length,100);
  assert.equal(dialogues.length,100);
  for(const c of cases){
    const pair=dialogues[c.id-1];
    assert.equal(pair.length,2);
    const original=pair[c.activeTasks.length?1:0];
    assert.equal(original.message,c.message);
    assert.equal(clean(original.expected),clean(c.expected));
    for(const t of pair) {
      assert.ok(t.message.trim());
      assert.ok(t.expected.every(i=>i.intent));
    }
  }
});
test("reject malformed, conflicting and unauthorized tool arguments",()=>{
  for(const item of [action("SEND_SMS"),action("PRICING",{quantity:-1}),action("PRICING",{quantity:1,dollarAmount:5}),
    action("TRANSFER",{to:"+12025550100"}),action("CHECK_INVENTORY",{flavor:"Cake"}),action("MENU",{quantity:7})]){
    assert.throws(()=>decodePlan(JSON.stringify([item])));
  }
});
test("model request goes first, sees the ordered draft and never sees scoring data or live credentials",async()=>{
  const conversation=createConversation();
  const stock=(flavor,quantity)=>action("CHECK_INVENTORY",{flavor,quantity});
  const first=[stock("Chocolate Chip",14),stock("Peanut Butter",7)];
  const changed=[stock("Chocolate Chip",14),stock("Peanut Butter",14)];
  const plans=[first,changed,[action("RECAP")]];
  const inputs=[];
  const ai={generate:async ({prompt})=>{inputs.push(JSON.parse(prompt));return JSON.stringify(plans.shift())}};
  const ask=message=>runLlmFirstAgent(message,{now,conversation,ai,db:{prepare(){assert.fail("live DB")}},callOptions:{transfer:"secret"}});
  await ask("I need fourteen chocolate chip and seven peanut butter");
  await ask("Make the second fourteen");
  const result=await ask("Read that back");
  assert.deepEqual(inputs[1].draft.map(i=>i.quantity),[14,7]);
  assert.equal(inputs[2].recent.length,2);
  assert.doesNotMatch(JSON.stringify(inputs),/expected|secret/);
  assert.match(result.response,/14 Chocolate Chip and 14 Peanut Butter/);
});
test("the tool executor owns prices and unavailable models cannot initiate actions",async()=>{
  const ai={generate:async()=>JSON.stringify([action("PRICING",{dollarAmount:20})])};
  const r=await runLlmFirstAgent("What does twenty bucks get me?",{now,ai});
  assert.match(r.response,/28/);
  const failed=await runLlmFirstAgent("help",{now,ai:{generate:async()=>{throw Error("timeout")}}});
  assert.equal(failed.source,"UNAVAILABLE");
  assert.deepEqual(failed.routed.actions,[]);
});
