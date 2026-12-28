import { runStructuredAgent } from "../worker/ai/structured-agent.mjs";
import { createConversation } from "../worker/ai/conversation/memory.mjs";
import handbook from "../worker/business/knowledge.json" with { type: "json" };

const scenarios = [
  ["Our marching band needs new uniforms. Could selling your treats help cover that?"],
  ["Can a care package go straight to my kid in Michigan?", "Could I put a few words from Dad in there too?"],
  ["I need one party tray for 90 people, one apiece. What's the smallest size that works?", "Could you mail that to Richmond?"],
  ["I'm by Chipotle. Am I anywhere near you?"],
  ["If I buy the monthly plan in December, could the first shipment leave in December?", "Does it renew by itself?"],
  ["I paid online. Is showing the confirmation on my phone all I need when I come in?"],
  ["Can you print my firm's initials on every bag?"],
  ["Do you validate parking if I spend thirty bucks?"],
  ["If I submit an online pickup now, could I grab it at 3 today?"],
  ["When do you shut today and what does twenty bucks get me in regular cookies?"],
  ["I'm after some sugar cookies.", "Make it nine. Can you promise they're there?"],
  ["What time do you open on Sundays?"]
];
const model = "llama3.2:3b";
const baseUrl = "http://ollama:11434";
const now = new Date("2026-12-22T14:00:00-05:00");
const system = [
  "You are Cookie, a friendly phone receptionist at Iverson Cookies. Respond directly in first person in one or two short sentences. Address every question using only these facts and conversation context. If unknown, admit it and offer staff help. Clarify ambiguity. Never invent stock or claim actions. Ask for flavor and approximate quantity before suggesting a staff check. Sugar cookies are Snickerdoodles.",
  "It's Tuesday December 22 2026, 2 PM local. Monday through Saturday 10 AM to 8 PM, Sunday noon to 6 PM. Regular cookies sell in increments of 7 for $5 up to $50.",
  ...handbook.facts.map(f => f.answer)
].join("\n");

async function direct(messages) {
  const res = await fetch(baseUrl + "/api/chat", {
    method: "POST", headers: {"Content-Type":"application/json"},
    body: JSON.stringify({model, messages, stream:false, options:{temperature:0, num_predict:100}}),
    signal: AbortSignal.timeout(60000)
  });
  if (!res.ok) throw new Error(String(res.status));
  return (await res.json()).message.content;
}

await direct([{role:"user",content:"Say hello."}]);
const times = {current:[], direct:[]};
for (const [index, turns] of scenarios.entries()) {
  const conversation = createConversation();
  const messages = [{role:"system",content:system}];
  for (const question of turns) {
    messages.push({role:"user",content:question});
    const row = {question};
    for (const mode of index % 2 ? ["direct","current"] : ["current","direct"]) {
      const start = performance.now();
      if (mode === "direct") {
        row.direct = await direct(messages);
        messages.push({role:"assistant",content:row.direct});
      } else {
        const result = await runStructuredAgent(question,{conversation,now,model,baseUrl});
        row.current = result.response;
        row.source = result.source;
      }
      row[mode+"Ms"] = Math.round(performance.now()-start);
      times[mode].push(row[mode+"Ms"]);
    }
    console.log(JSON.stringify(row));
  }
}
for (const [mode, values] of Object.entries(times)) {
  values.sort((a,b)=>a-b);
  console.log(mode, {turns:values.length, meanMs:Math.round(values.reduce((a,b)=>a+b)/values.length), under500:values.filter(v=>v<500).length});
}
