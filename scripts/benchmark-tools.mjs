// Replay only synthetic conversations, without D1, phone, SMS or payment capabilities.
import { dialogues } from "../worker/ai/benchmark-dialogues.mjs";
import { clean } from "../worker/ai/benchmark-cases.mjs";
import { runHybridAgent } from "../worker/ai/hybrid.mjs";
import { createConversation } from "../worker/ai/conversation/memory.mjs";

const limit=Number(process.argv[2] ?? dialogues.length);
if(!Number.isInteger(limit) || limit<1 || limit>dialogues.length) throw Error("Choose 1–100 conversations");
const provider=process.env.LIVE_AI_PROVIDER || "ollama";
if(provider!=="ollama" && process.env.ALLOW_REMOTE_BENCHMARK!=="true") throw Error("Set ALLOW_REMOTE_BENCHMARK=true to allow remote inference");
if(provider==="cloudflare") throw Error("Use a Workers AI binding in a Worker, not Node");
const rows=[];
for(const mode of ["hybrid","tools"]) {
  const env={LIVE_AI_PROVIDER:provider,LIVE_AI_MODEL:process.env.LIVE_AI_MODEL,RELAY_AGENT:mode,
    OLLAMA_BASE_URL:process.env.OLLAMA_BASE_URL || "http://localhost:11434",
    XAI_API_KEY:process.env.XAI_API_KEY,OPENAI_API_KEY:process.env.OPENAI_API_KEY,GEMINI_API_KEY:process.env.GEMINI_API_KEY};
  let correct=0,complete=0,fallback=0,planned=0;
  const times=[];
  for(const turns of dialogues.slice(0,limit)) {
    const conversation=createConversation();
    let ok=true;
    for(const {message,expected} of turns) {
      const result=await runHybridAgent(message,{conversation,env,now:new Date("2026-12-22T14:00:00-05:00")});
      const items=[...(result.detected?.intents ?? [])];
      if(result.detected?.menuOffer) items.push({intent:"MENU"});
      const pass=clean(items)===clean(expected) && !result.detected?.products?.length && !result.detected?.knowledge?.length;
      if(pass) correct++; else ok=false;
      if(result.path==="fallback") fallback++;
      if(result.path==="tools") planned++;
      times.push(result.latency.milliseconds);
    }
    if(ok) complete++;
  }
  times.sort((a,b)=>a-b);
  rows.push({mode,provider,conversations:limit,complete,turns:times.length,correct,planned,fallback,p95Ms:times[Math.ceil(times.length*.95)-1]});
}
console.table(rows);
if(!rows[1].planned) throw Error("No tool plans returned. Verify model availability before comparing results.");
