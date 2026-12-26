export async function generate({
  prompt,
  system,
  model,
  baseUrl = "http://ollama:11434",
  temperature = 0,
  maxTokens = 128,
  format,
  timeoutMs = 30000,
  signal
}) {
  const response = await fetch(
    `${baseUrl}/api/generate`,
    {
      method: "POST",

      headers: {
        "Content-Type": "application/json"
      },

      body: JSON.stringify({
        model,
        prompt,
        system,
        stream: false,
        format,

        options: {
          temperature,
          num_predict: maxTokens
        }
      }),

      signal: signal
        ? AbortSignal.any([
            signal,
            AbortSignal.timeout(timeoutMs)
            ])
        : AbortSignal.timeout(timeoutMs)
    }
  );

  if (!response.ok) {
    throw new Error(
      `Ollama request failed: ${response.status}`
    );
  }

  const data = await response.json();

  if (typeof data.response !== "string") {
    throw new Error("Invalid Ollama response");
  }

  return data.response;
}

