import { generateResponse } from "./ollama.mjs";

async function warmup() {
  console.log("Warming up Cookie AI...");

  const start = performance.now();

  try {
    await generateResponse("Hello!");

    const duration = performance.now() - start;

    console.log(`Cookie AI ready in ${duration.toFixed(0)}ms`);
  } catch (error) {
    console.error("Warmup failed:", error.message);
    process.exitCode = 1;
  }
}

await warmup();