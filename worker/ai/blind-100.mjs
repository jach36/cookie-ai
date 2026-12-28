import {interpretTasks} from './intent/tasks.mjs';
import {routeIntents} from './actions/router.mjs';
import {executeTools} from './actions/executor.mjs';
import {generateConversationResponse} from './conversation/response.mjs';
const categories="Slang Hours Pricing Inventory Followups Corrections Multiple Ambiguous Emotional Unrelated".split(" ");
const data=`H|When do you guys call it a night?
P:14|What'll fourteen cookies set me back?
S:s:3|Y'all sitting on three of those sugar joints?
M|What kinda flavors you rocking?
P:$15|What's fifteen bucks gonna get me?
S:c|Any choco still kicking around?
H|Can I swing by before you lock up tonight?
S:p:6|Hook me up with six peanut butter ones
T|Put the boss on the line real quick
R|Can you stash some for me till I pull up?
H:Saturday|How early can I come Saturday?
H:Sunday|Is Sunday a shorter day?
H:tomorrow|Can I stop by tomorrow evening?
H|Are the doors locked yet?
H:Friday|When does the Friday shift end for customers?
H:Monday|Do you take walk ins on Monday mornings?
H|Is there still time to get there tonight?
H:Wednesday|What are your Wednesday hours like?
H|Are you taking customers at the moment?
H:Thursday|What time can I start shopping Thursday?
P:$25|What size package does twenty five dollars buy?
P:21|Quote me a price for twenty one cookies
P:$10|How many fit in a ten dollar box?
P:35|How much would thirty five cost?
P:$50|How many come in the $50 size?
P:s:7|Price on seven snickerdoodles please
P|What's the least I can spend?
P:6|What would half a dozen run me?
P:c:14|How much for fourteen chocolate chip cookies?
P:$30|If my budget is thirty bucks how many can I buy?
S:o:9|Could you check for nine oatmeal raisin?
S:f|Did the double fudge sell out?
S:b:4|Are there still four butter crunch in the case?
S:p|Did you bake any peanut butter today?
S:s:12|Would you have a dozen sugar cookies on hand?
S:c:1|Is there even one chocolate chip left?
S:o:7,S:p:7|Oatmeal raisin and peanut butter seven each please
S:s|Is the snickerdoodle tray empty?
S:f:2|Check if you have a couple double fudge please
S:c:8,S:s:3|Can I find eight chocolate chip and three sugar there?
S:o:5|Five please|S:o
S:c:10|Chocolate chip please|S:10
H:Friday|How about Friday?|H
S:p:7|Are those available right now?|S:p:7
S:f:14|Fourteen would be great|S:f
S:c:4,S:s:4|Four of each|S:c,S:s
S:s:9|The sugar ones|S:9
S:b:6|Do you still have them left?|S:b:6
P:$20|And for twenty dollars?|P:$10
H:tomorrow|What about tomorrow?|H
S:c:8|Actually eight please|S:c:5
S:o:6|Half that|S:o:12
S:p:12|Double it|S:p:6
S:f:5|Make it five instead|S:f:9
S:c:4,S:s:10|Change the second to ten|S:c:4,S:s:2
S:b:7|Sorry I meant seven|S:b:3
S:p:7|Peanut butter instead of sugar please|S:s:7
S:s:6|No wait six instead of twelve|S:s:12
P:$15|Actually make that fifteen dollars|P:$5
S:s:3,S:o:7|Change the first to three|S:s:10,S:o:7
H,M|Are you open and what flavors are on the menu?
H,S:p:4|When do you close and are four peanut butter left?
M,P|What kinds do you sell and what are the prices?
P:$15,H|How many for fifteen bucks and when do you open?
H:Sunday,S:s|Are you open Sunday and is sugar in stock?
S:c:7,R|Do you have seven chocolate chip and can you hold them?
H,T|What time do you close and can I speak with the owner?
S:o:6,P:o:6|Are six oatmeal raisin available and what would they cost?
M,H:Saturday|List the flavors and tell me Saturday hours
H:tomorrow,P:14|When do you open tomorrow and how much for fourteen cookies?
U|Uh the uh never mind that thing
S:7|Do you have seven cookies available?
S:p|Any peanut butter left in the shop?
U|That one over there
S|Can you check if any cookies are left at all?
U|Er um hmm
S:f|Could you see if double fudge is still around?
U|You know the usual thing
S:12|I need a dozen cookies in stock
U|What about it then?
S:s|I was so sad you sold out yesterday. Is sugar available now?
T|I'm really upset and need to talk to a manager
H|I'm rushing over and worried I'll miss you. When do you close?
S:c:7|My kid will be crushed if there aren't seven chocolate chip left. Can you check?
G|You made my birthday so much better thank you
P:$10|I'm embarrassed to ask but how many can I get for ten bucks?
R|I'm afraid they'll sell out. Could you save me some?
S:p|I drove all that way for nothing last week. Any peanut butter today?
T|This is frustrating. Let me talk to a real person
G|I'm having a rough day and just wanted to say hi
G|Is it raining downtown?
G|Who won the basketball game last night?
G|Tell me something funny about cats
G|Can you help me with my algebra homework?
G|How do I reset my router?
G|What's your favorite movie?
G|Can you sing a lullaby?
G|Where can I get my tires changed?
G|What's the capital of Peru?
G|Should I bring an umbrella?`;
const labels={H:"BUSINESS_HOURS",S:"CHECK_INVENTORY",P:"PRICING",M:"MENU",R:"RESERVATION",T:"TRANSFER",G:"GENERAL",U:"UNKNOWN"};
const menu={s:"Snickerdoodles",c:"Chocolate Chip",o:"Oatmeal Raisin",f:"Double Fudge",p:"Peanut Butter",b:"Butter Crunch"};
function parse(code){
 return code.split(",").map(part=>{
 const [key,...args]=part.split(":");
 const item={intent:labels[key]};
 for(const x of args){
 if(key==="H") item.day=x;
 else if(menu[x]) item.flavor=menu[x];
 else if(x.startsWith("$")) item.dollarAmount=Number(x.slice(1));
 else item.quantity=Number(x);
 }
 return item;
 });
}
const rows=data.split("\n");
if(rows.length!==100) throw Error(rows.length);
const clean=items=>items.map(i=>[i.intent,i.flavor?.toLowerCase(),i.quantity,i.dollarAmount,i.day?.toLowerCase()]).map(JSON.stringify).sort().join("|");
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
