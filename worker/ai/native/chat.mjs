export async function chat(messages, tools, {
  model = "qwen2.5:3b", baseUrl = "http://ollama:11434", signal,
} = {}) {
  const response = await fetch(baseUrl + "/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: signal ?? AbortSignal.timeout(30000),
    body: JSON.stringify({
      model, messages, tools, stream: false,
      options: { temperature: 0, num_predict: 220 },
    }),
  });
  if (!response.ok) throw new Error("Ollama chat failed: " + response.status);
  const data = await response.json();
  if (data.done_reason === "length" || data.message?.role !== "assistant" ||
      typeof data.message.content !== "string" ||
      (data.message.tool_calls != null && !Array.isArray(data.message.tool_calls))) {
    throw new Error("Invalid or truncated chat response");
  }
  return data.message;
}
