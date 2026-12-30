// Read per request so switching the Worker variable needs no code change.
export function liveCounterEnabled(env) {
  return String(env?.LIVE_COUNTER_ENABLED ?? "true").trim().toLowerCase() !== "false";
}

export const counterPausedReply = "I can't confirm what's in stock right now. You can check the pickup menu at Iverson Cookies dot com.";
