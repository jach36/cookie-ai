import { detectIntent } from "./intent/intent.mjs";
import { routeIntents } from "./actions/router.mjs";
import { executeTools } from "./actions/executor.mjs";

export async function processMessage(
  message,
  now = new Date()
) {
  const start = performance.now();

  const detected = await detectIntent(message);

  const routed = routeIntents(detected);

  const executed = await executeTools(routed, now);

  const duration = performance.now() - start;

  return {
    message,
    detected,
    routed,
    executed,
    latency: {
      milliseconds: Math.round(duration),
      seconds: Number((duration / 1000).toFixed(2)),
    },
  };
}