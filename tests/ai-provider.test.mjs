import test from "node:test";
import assert from "node:assert/strict";
import { runStructuredAgent } from "../worker/ai/structured-agent.mjs";
import { createProvider } from "../worker/ai/providers/provider.mjs";

const question = "Could my kid across the country get a box from you?";
const now = new Date("2026-12-22T14:00:00-05:00");

test("bound Worker classifies through AI and keeps FAQ answers grounded",async t=>{
  const network = t.mock.method(globalThis,"fetch",()=>{throw Error("unexpected network")});
  const calls=[];
  const env={AI:{run:async (model,input)=>{
    calls.push({model,input});
    return {response:{labels:["FAQ_shipping"]}};
  }}};
  const result=await runStructuredAgent(question,{callOptions:{env},now});
  assert.equal(result.source,"CLOUDFLARE");
  assert.match(result.response,/continental United States/i);
  assert.equal(calls.length,1);
  assert.match(calls[0].model,/llama-3.3/);
  assert.equal(calls[0].input.response_format.type,"json_schema");
  assert.equal(calls[0].input.messages[1].content,question);
  await runStructuredAgent("What time do you close?",{env,now});
  assert.equal(calls.length,1);
  assert.equal(network.mock.callCount(),0);
});

test("configured model handles clarification and receives no secrets",async()=>{
  const calls=[];
  const env={AI_PROVIDER:"cloudflare",AI_MODEL:"test-model",TWILIO_AUTH_TOKEN:"never-send-this",AI:{run:async(model,input)=>{
    calls.push({model,input});
    return {response:input.response_format?'{"labels":["UNKNOWN"]}':"Did you mean a gift box?"};
  }}};
  const result=await runStructuredAgent(question,{env,now});
  assert.equal(result.response,"Did you mean a gift box?");
  assert.deepEqual(calls.map(c=>c.model),["test-model","test-model"]);
  assert.doesNotMatch(JSON.stringify(calls),/never-send-this/);
});

test("explicit Ollama works even with an AI binding",async t=>{
  const request=t.mock.method(globalThis,"fetch",async()=>Response.json({response:"hello"}));
  const provider=createProvider({AI_PROVIDER:"ollama",AI:{},AI_MODEL:"local",OLLAMA_BASE_URL:"http://local:11434"});
  assert.equal(await provider.generate({prompt:"hi"}),"hello");
  assert.equal(request.mock.calls[0].arguments[0],"http://local:11434/api/generate");
  assert.equal(JSON.parse(request.mock.calls[0].arguments[1].body).model,"local");
});

test("missing binding, malformed labels and cancellation fail safely",async()=>{
  await assert.rejects(createProvider({AI_PROVIDER:"cloudflare"}).generate({prompt:"hi"}),/binding/i);
  const env={AI:{run:async()=>({response:{labels:["FAKE"]}})}};
  assert.equal((await runStructuredAgent(question,{env,now})).source,"UNAVAILABLE");
  const controller=new AbortController();
  const pending=createProvider({AI:{run:()=>new Promise(()=>{})}}).generate({prompt:"hi",signal:controller.signal});
  controller.abort();
  await assert.rejects(pending,{name:"AbortError"});
});

test("Cloudflare handles both passes while reply validation rejects invented availability",async()=>{
  for (const answer of ["That sounds like a long day!", "I have 20 cookies in stock."]) {
    const calls = [];
    const env={AI:{run:async (_,input)=>{
      calls.push(input);
      return {response:input.response_format ? {labels:["GENERAL"]} : answer};
    }}};
    const result=await runStructuredAgent("My commute was quite the adventure.",{env,now});
    assert.equal(calls.length,answer.includes("stock") ? 3 : 2);
    assert.equal(result.responseSource,answer.includes("stock") ? "REPAIR" : "AI_GENERATED");
    assert.equal(result.source,"CLOUDFLARE");
    assert.equal(result.response===answer,!answer.includes("stock"));
  }
});

test("unavailable provider never falls back to another network",async t=>{
  const network=t.mock.method(globalThis,"fetch",()=>{throw Error("unexpected network")});
  const result=await runStructuredAgent(question,{env:{AI_PROVIDER:"cloudflare"},now});
  assert.equal(result.source,"UNAVAILABLE");
  assert.ok(result.response);
  assert.equal(network.mock.callCount(),0);
});
