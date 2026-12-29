import { runHybridAgent } from "../worker/ai/hybrid.mjs";
import { createConversation } from "../worker/ai/conversation/memory.mjs";
import { runStructuredAgent } from "../worker/ai/structured-agent.mjs";
import { runLlmFirstAgent } from "../worker/ai/llm-first.mjs";
import { dialogues } from "../worker/ai/benchmark-dialogues.mjs";
import { cases,clean } from "../worker/ai/benchmark-cases.mjs";
import { appendFileSync,existsSync,readFileSync } from "node:fs";

const model="@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const account=process.env.CLOUDFLARE_ACCOUNT_ID;
const token=process.env.CLOUDFLARE_API_TOKEN;
const file=process.argv[2];
if(!file || !account || !token || !/^[a-f0-9]{32}$/.test(account)) throw Error("Specify JSONL output, CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN");
const now=new Date("2026-12-22T14:00:00-05:00");
const engines={current:runStructuredAgent,first:runLlmFirstAgent};
const previous=existsSync(file)?readFileSync(file,"utf8").trim().split("\n").filter(Boolean).map(JSON.parse):[];
const seen=new Set(previous.map(r=>r.id+":"+r.engine));
async function run(engine,c,conversation){
  const usage={calls:0,input:0,output:0,errors:[]};
  const env={AI_PROVIDER:"cloudflare",AI_MODEL:model,AI:{async run(name,input){
    usage.calls++;
    try{
      const res=await fetch("https://api.cloudflare.com/client/v4/accounts/"+account+"/ai/run/"+model,{
        method:"POST",headers:{"content-type":"application/json",Authorization:"Bearer "+token},
        signal:AbortSignal.timeout(15000),body:JSON.stringify(input)
      });
      const data=await res.json();
      if(!res.ok || !data.success) throw Error("Cloudflare "+res.status+" "+data.errors?.[0]?.code);
      const {result}=data;
      usage.input+=result.usage?.prompt_tokens ?? 0;
      usage.output+=result.usage?.completion_tokens ?? 0;
      return {response:result.response ?? result.choices?.[0]?.message?.content};
    }catch(e){usage.errors.push(e.message);throw e;}
  }}};
  const start=performance.now();
  const result=await engines[engine](c.message,{conversation,env,now,inventoryNow:now});
  const ms=Math.round(performance.now()-start);
  const actual=result.detected?.intents ?? (result.responseSource==="HOURS"?
    [{intent:"BUSINESS_HOURS",day:result.hoursDay==="today"?null:result.hoursDay}]:[]);
  if(engine==="hybrid" || process.argv.includes("--hybrid")) return {
    message:c.message, actual, source:result.source, reply:result.response, ms, usage,
    controls:result.detected?.controls, knowledge:result.detected?.knowledge,
    path:result.path, draft:conversation.draft, ended:result.executed?.results?.some(t=>t.endCall)
  };
  const labels=tasks=>tasks.map(i=>i.intent).sort().join(",");
  const available=result.source!=="UNAVAILABLE";
  return {id:c.id,category:c.category,engine,model,message:c.message,expected:c.expected,
    actual,source:result.source,reply:result.response,ms,usage,
    exact:available && clean(actual)===clean(c.expected),labels:available && labels(actual)===labels(c.expected)};
}
if(process.argv.includes("--hybrid")){
  const suite="hybrid-v1";
  if(previous.some(r=>r.suite!==suite || r.model!==model)) throw Error("Use a separate results file");
  engines.hybrid=runHybridAgent;
  const queue=[];
  let category,id=0;
  for(const line of readFileSync(new URL("../benchmarks/hybrid/unseen.txt",import.meta.url),"utf8").trim().split(/\r?\n/)){
    if(line.startsWith("#")){category=line.slice(2);continue;}
    if(!line.trim()) continue;
    id++;
    const fields=line.split("|");
    for(let i=0;i<3;i++){
      const engine=Object.keys(engines)[(id+i)%3];
      if(!seen.has(id+":"+engine)) queue.push({id,category,engine,fields});
    }
  }
  async function replay(){
    while(queue.length){
      const {id,category,engine,fields}=queue.shift();
      const conversation=createConversation(),turns=[];
      for(let i=0;i<fields.length;i+=2){
        const turn=await run(engine,{message:fields[i+1]},conversation);
        if(turn.usage.errors.length) throw Error(turn.usage.errors.join(","));
        turns.push({...turn,expected:fields[i]});
      }
      appendFileSync(file,JSON.stringify({suite,model,id,category,engine,turns})+"\n");
    }
  }
  await Promise.all(Array.from({length:5},replay));
  process.exit(0);
}
if(process.argv.includes("--replays")){
  const calls=[
    ["Do you guys have any sugar cookies?", "Actually, before that, what time do you guys close?", "Okay. 14, please.", "I said 14, please."],
    ["I need 14 chocolate chip and 7 peanut butter cookies.", "Actually, make the 2nd 1, 14.", "And change the chocolate chip to 21.", "Pickup.", "Can you repeat what I asked for?"]
  ];
  for(const [i,messages] of calls.entries()) for(const engine of Object.keys(engines)){
    if(seen.has((i+1)+":"+engine))continue;
    const conversation=createConversation(),turns=[];
    for(const message of messages){
      const row=await run(engine,{message,expected:[]},conversation);
      if(row.usage.errors.length)throw Error(row.usage.errors.join(","));
      turns.push({message,reply:row.reply,source:row.source,actual:row.actual,ms:row.ms,usage:row.usage});
    }
    appendFileSync(file,JSON.stringify({id:i+1,engine,turns})+"\n");
  }
  process.exit(0);
}
const limit=Number(process.argv[3]??100);
const multi=process.argv.includes("--dialogues");
if(previous.some(r=>Boolean(r.turns)!==multi))throw Error("Choose a separate output file for each suite");
const queue=cases.slice(0,limit);
async function work(){
while(queue.length){
  const c=queue.shift();
  for(const engine of c.id%2?["first","current"]:["current","first"]){
    if(seen.has(c.id+":"+engine))continue;
    if(multi){
      const conversation=createConversation();
      const turns=[];
      for(const item of dialogues[c.id-1]){
        const turn=await run(engine,{...c,...item},conversation);
        if(turn.usage.errors.length)throw Error(turn.usage.errors.join(","));
        turns.push(turn);
      }
      appendFileSync(file,JSON.stringify({id:c.id,engine,turns})+"\n");
      continue;
    }
    const conversation={...createConversation(),activeTasks:structuredClone(c.activeTasks)};
    const row=await run(engine,c,conversation);
    appendFileSync(file,JSON.stringify(row)+"\n");
    if(limit<=3 || row.usage.errors.length) console.log(row);
    if(row.usage.errors.length) throw Error("Provider failure; check quota and connectivity");
  }
  if(c.id%10===0)console.log("Completed",c.id);
}
}
await Promise.all(Array.from({length:multi?3:1},work));
