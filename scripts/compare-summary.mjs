import {readFileSync} from "node:fs";
const load=path=>readFileSync(path,"utf8").trim().split("\n").map(JSON.parse);
const sum=a=>a.reduce((x,y)=>x+y,0);
function stats(rows){
  const ms=rows.map(r=>r.ms).sort((a,b)=>a-b);
  const usage=k=>sum(rows.map(r=>r.usage[k]));
  return {n:rows.length,exact:rows.filter(r=>r.exact).length,labels:rows.filter(r=>r.labels).length,
    unavailable:rows.filter(r=>r.source==="UNAVAILABLE").length,avg:Math.round(sum(ms)/rows.length),
    median:ms[Math.ceil(ms.length*.5)-1],p95:ms[Math.ceil(ms.length*.95)-1],
    calls:usage("calls"),input:usage("input"),output:usage("output")};
}
for (const path of process.argv.slice(2)){
  const rows=load(path);
  const multi=Boolean(rows[0].turns);
  const summaries=[],byId=new Map();
  for (const engine of ["current","first"]){
    const subset=rows.filter(r=>r.engine===engine);
    if(subset.length!==100 || new Set(subset.map(r=>r.id)).size!==100)throw Error("Expected 100 distinct cases per engine");
    const turns=multi?subset.flatMap(r=>r.turns):subset;
    if(turns.some(t=>typeof t.exact!=="boolean")) throw Error("Invalid case");
    for (const row of subset){
      if(!byId.has(row.id))byId.set(row.id,{});
      byId.get(row.id)[engine]=row;
    }
    summaries.push({engine,...stats(turns),...(multi?{second:subset.filter(r=>r.turns[1].exact).length,both:subset.filter(r=>r.turns.every(t=>t.exact)).length}:{})});
  }
  console.log(path);
  console.table(summaries);
  const totals={};
  for(const {current,first} of byId.values()){
    const list=r=>multi?r.turns:[r];
    const messages=r=>list(r).map(t=>[t.message,t.expected,t.model]);
    if(JSON.stringify(messages(current))!==JSON.stringify(messages(first))) throw Error("Unmatched cases");
    const name=list(current)[0].category;
    const tally=totals[name]??={current:0,first:0};
    for (const row of [current,first]) tally[row.engine]+=Number(list(row).every(t=>t.exact));
  }
  console.table(totals);
}
