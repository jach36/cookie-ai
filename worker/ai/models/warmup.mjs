import { generateResponse } from "./ollama.mjs";
import { interpretTasks } from "../intent/tasks.mjs";

async function warmup() {
  console.log("Warming up Cookie AI...");

  const start = performance.now();

  try {
    console.log("Warming up conversational model...");

    await generateResponse("Hello!");

    console.log("Warming up intent recognition...");

    await interpretTasks(
      "Could the bakery support a school benefit?", "http://ollama:11434", "llama3.2:3b"
    );

    const duration = performance.now() - start;

    console.log(
      `Cookie AI ready in ${(duration / 1000).toFixed(2)} seconds`
    );
  } catch (error) {
    console.error("Warmup failed:", error.message);
    process.exitCode = 1;
  }
}

await warmup();