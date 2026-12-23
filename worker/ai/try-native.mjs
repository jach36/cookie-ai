import { runAgent } from "./native/agent.mjs";
import { createConversation } from "./conversation/memory.mjs";

const prompts = process.argv.slice(2);
const conversation = createConversation();
for (const prompt of prompts.length ? prompts : ["What time do you close today?", "How many cookies do I get for 20 dollars?", "Tell me a cookie joke."]) {
  const { response, trace, source, latency } = await runAgent(prompt, { conversation });
  console.log({ prompt, response, calls:trace.map(t=>t.name), source, latency });
}
