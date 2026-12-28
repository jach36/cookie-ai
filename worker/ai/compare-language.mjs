import {interpretTasks} from "./intent/tasks.mjs";
import {interpretLanguage as baseline} from "./intent/intent.mjs";
import {routeIntents} from "./actions/router.mjs";
import {executeTools} from "./actions/executor.mjs";
import {generateConversationResponse} from "./conversation/response.mjs";
import {normalizeFlavor} from "../business/normalize.mjs";
import {isDeepStrictEqual} from "node:util";

const stock = (quantity, flavor="Snickerdoodles") => ({intent:"CHECK_INVENTORY", flavor, quantity});
const hours = {intent:"BUSINESS_HOURS"};
const cases = [
  ["Yo what's good, y'all still open?", [hours]],
  ["What's the damage for a dozen cookies?", [{intent:"PRICING",quantity:12}]],
  ["Lemme get seven of them sugar cookies.", [stock(7)]],
  ["Yes yall have that in stock?", [stock(7)], "Customer: Lemme get seven of them sugar cookies."],
  ["When do y'all shut up shop?", [hours]],
  ["How many cookies can I get for twenty bucks?", [{intent:"PRICING",dollarAmount:20}]],
  ["Actually make that fourteen.", [stock(14)], "Customer: Can I get seven sugar cookies?"],
  ["Got seven sugar and two peanut butter cookies?", [stock(7),stock(2,"Peanut Butter")]],
  ["How's your day going?", [{intent:"GENERAL"}]],
  ["blorp zibble", [{intent:"UNKNOWN"}]],
];
const url = "http://ollama:11434";
const args = process.argv.slice(2);
const interpretLanguage = args.includes("--tasks") ? interpretTasks : baseline;
const models = args.filter(arg=>arg!=="--tasks");
for (const model of models.length ? models : ["llama3.2:3b","qwen2.5:3b"]) {
  console.log(model);
  await interpretLanguage("Hello",url,model).catch(e=>console.warn("Warmup:",e.message));
  const times = [];
  let passed = 0;
  for (const [message,expected,history] of cases) {
    const context = interpretLanguage === interpretTasks ? {} : history;
    let start = performance.now();
    try {
      if (history && interpretLanguage === interpretTasks) {
        await interpretTasks(history.replace(/^Customer: /,""),url,model,context);
        start = performance.now();
      }
      const {intents} = await interpretLanguage(message,url,model,context);
      const actual = intents.map(item=>Object.fromEntries(Object.entries({
        ...item, flavor:normalizeFlavor(item.flavor), day:item.day==="today"?null:item.day
      }).filter(([,value])=>value!=null)));
      const ok = isDeepStrictEqual(actual,expected);
      const routed = routeIntents({intents:actual});
      const executed = await executeTools(routed,new Date("2026-12-22T14:00:00-05:00"),null,null);
      const reply = generateConversationResponse(executed);
      passed += Number(ok);
      console.log(JSON.stringify({message,ok,actual,reply,ms:Math.round(performance.now()-start)}));
    } catch(e) { console.log(message,e.message); }
    times.push(Math.round(performance.now()-start));
  }
  times.sort((a,b)=>a-b);
  const mid = Math.floor(times.length / 2);
  const medianMs = times.length % 2 ? times[mid] : (times[mid-1]+times[mid])/2;
  console.log({model,passed,total:cases.length,medianMs,times});
}
