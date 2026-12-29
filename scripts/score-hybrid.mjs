import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { parse, clean } from "../worker/ai/benchmark-cases.mjs";

const read = name => readFileSync(new URL("../benchmarks/hybrid/"+name,import.meta.url),"utf8").trim().split(/\r?\n/);
const cases = read("unseen.txt").filter(line=>line && !line.startsWith("#")).map(line=>line.split("|"));
const rows = read("results.jsonl").map(JSON.parse);
const engines = ["current","first","hybrid"];
assert.equal(rows.length,300);
assert.equal(new Set(rows.map(r=>r.engine+r.id)).size,300);
assert.equal(new Set(rows.map(r=>r.model)).size,1);

function normalize(tasks){
  return clean(tasks.map(t=>{
    const day=t.day?.toLowerCase().replace(/^this /,"");
    return {...t,day:day==="today"?null:day};
  }));
}

function matches(t,opening){
  if(t.source==="UNAVAILABLE" || t.knowledge?.length) return false;
  if(t.expected==="RECAP"){
    const items=parse(opening);
    return !t.actual.length && t.controls?.join()==="RECAP" &&
      normalize(t.draft??[])===normalize(items) &&
      items.every(i=>new RegExp("\\b"+i.quantity+"\\s+"+i.flavor+"\\b","i").test(t.reply));
  }
  if(t.controls?.length) return false;
  if(t.expected==="GOODBYE") return Boolean(t.ended && normalize(t.actual)===clean([{intent:"GOODBYE"}]));
  return !t.ended && normalize(t.actual)===normalize(parse(t.expected));
}

for(const r of rows){
  assert(engines.includes(r.engine));
  assert.deepEqual(r.turns.flatMap(t=>[t.expected,t.message]),cases[r.id-1]);
  for(const t of r.turns){
    assert.equal(t.usage.errors.length,0);
    t.ok=Boolean(matches(t,r.turns[0].expected));
  }
  r.ok=r.turns.every(t=>t.ok);
}

const summary=engines.map(engine=>{
  const runs=rows.filter(r=>r.engine===engine);
  const turns=runs.flatMap(r=>r.turns);
  const ms=turns.map(t=>t.ms).sort((a,b)=>a-b);
  const sum=key=>turns.reduce((n,t)=>n+t.usage[key],0);
  return {engine,complete:runs.filter(r=>r.ok).length,exact:turns.filter(t=>t.ok).length,
    followups:runs.flatMap(r=>r.turns.slice(1)).filter(t=>t.ok).length,
    mean:Math.round(ms.reduce((a,b)=>a+b)/ms.length),median:ms[104],p95:ms[199],
    calls:sum("calls"),input:sum("input"),output:sum("output")};
});
console.table(summary);
console.table(Object.entries(Object.groupBy(rows,r=>r.category)).map(([category,runs])=>({
  category,...Object.fromEntries(engines.map(e=>[e,runs.filter(r=>r.engine===e && r.ok).length]))
})));
for(const e of engines.slice(0,2)){
  const paired=rows.filter(r=>r.engine==="hybrid").map(r=>Number(r.ok)-Number(rows.find(o=>o.engine===e&&o.id===r.id).ok));
  console.log("Hybrid vs",e,"wins",paired.filter(x=>x>0).length,"losses",paired.filter(x=>x<0).length);
}
if(process.argv.includes("--misses")) for(const r of rows.filter(r=>!r.ok)){
  for(const t of r.turns.filter(t=>!t.ok)) console.log(r.id,r.engine,t.path,t.message,t.expected,clean(t.actual),t.reply);
}
