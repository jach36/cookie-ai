import {interpretTasks} from './intent/tasks.mjs';
import {routeIntents} from './actions/router.mjs';
import {executeTools} from './actions/executor.mjs';
import {generateConversationResponse} from './conversation/response.mjs';
import {categories,rows,parse,clean} from "./benchmark-cases.mjs";
const url="http://ollama:11434";
for(const model of ["qwen2.5:3b","llama3.2:3b"]){
 const stats = {
  CONTEXT: { total: 0, correct: 0, times: [] },
  FAST_PATH: { total: 0, correct: 0, times: [] },
  OLLAMA: { total: 0, correct: 0, times: [] }
 };
 await interpretTasks("Hello",url,model).catch(()=>{});
 for(const [id,line] of rows.entries()){
 const [code,message,ctx]=line.split("|");
 const expected=parse(code),activeTasks=ctx?parse(ctx):[];
 const row={model,id:id+1,category:categories[Math.floor(id/10)],message,activeTasks,expected};
 const start=performance.now();
 try {
 const {intents, source}=await interpretTasks(message,url,model,{activeTasks});
 row.source = source;
 row.actual=intents;
 row.ok=clean(intents)===clean(expected);
 row.labels=JSON.stringify(intents.map(i=>i.intent).sort())===JSON.stringify(expected.map(i=>i.intent).sort());
 const routed=routeIntents({intents});
 row.clarifications=routed.clarifications;
 row.reply=generateConversationResponse(await executeTools(routed,new Date("2026-12-22T14:00:00-05:00"),null,null));
 }catch(e){row.error=e.message}
 row.ms=Math.round(performance.now()-start);
 if (stats[row.source]) {
  const bucket = stats[row.source];

  bucket.total++;
  bucket.times.push(row.ms);

  if (row.ok) {
    bucket.correct++;
  }
 }
 console.log(JSON.stringify(row));
 }
 const summary = Object.entries(stats).map(
  ([source, data]) => {
    const sorted = [...data.times].sort((a, b) => a - b);

    const average = data.total
      ? sorted.reduce((sum, time) => sum + time, 0)
        / data.total
      : 0;

    return {
      source,
      requests: data.total,
      correct: data.correct,
      accuracy: data.total
        ? ((data.correct / data.total) * 100)
            .toFixed(1) + "%"
        : "N/A",
      averageMs: average.toFixed(2),
      p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1] ?? 0
    };
  }
);

const totalCorrect = Object.values(stats)
  .reduce((sum, item) => sum + item.correct, 0);

const localRequests =
  stats.CONTEXT.total + stats.FAST_PATH.total;

const trackedRequests = Object.values(stats)
  .reduce((sum, item) => sum + item.total, 0);

console.log("\nModel:", model);
console.table(summary);

console.log(
  "Overall accuracy:",
  ((totalCorrect / rows.length) * 100).toFixed(1) + "%"
);

console.log(
  "AI bypass rate:",
  ((localRequests / rows.length) * 100).toFixed(1) + "%"
);

console.log(
  "Untracked requests:",
  rows.length - trackedRequests
);
}
