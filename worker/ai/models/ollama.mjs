import { SYSTEM_PROMPT } from "../conversation/personality.mjs";

export async function generateResponse(
  prompt,
  baseUrl = "http://ollama:11434",
  model = "qwen2.5:3b"
) {
  const response = await fetch(`${baseUrl}/api/generate`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      system: SYSTEM_PROMPT,
      prompt,
      stream: false,
      options: {
        temperature: 0.1,
        num_predict: 80,
      },
    }),
    signal: AbortSignal.timeout(30000),
  });

  if (!response.ok) {
    throw new Error(`Ollama error: ${response.status}`);
  }

  const data = await response.json();

  return data.response.trim();
}