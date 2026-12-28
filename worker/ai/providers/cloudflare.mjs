export async function generate({ binding, model, prompt, system, format, temperature = 0, maxTokens = 128, timeoutMs = 8000, signal }) {
  if (!binding?.run) throw new Error("Missing Workers AI binding AI");
  signal?.throwIfAborted();
  const input = {
    messages: [
      ...(system ? [{role:"system", content:system}] : []),
      {role:"user", content:prompt}
    ],
    temperature,
    max_tokens: maxTokens
  };
  if (format) {
    // JSON mode uses a top-level object. The classifier consumes the same array as Ollama.
    input.messages[0].content += '\nReturn only a JSON object with the ordered array under "labels".';
    input.response_format = {type:"json_schema", json_schema:{
      type:"object", properties:{labels:format}, required:["labels"], additionalProperties:false
    }};
  }
  let timer, cancel;
  const interrupted = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("Workers AI timed out")), timeoutMs);
    cancel = () => reject(signal.reason);
    signal?.addEventListener("abort", cancel, {once:true});
  });
  try {
    const result = await Promise.race([binding.run(model, input), interrupted]);
    const output = result?.response;
    if (format) {
      const parsed = typeof output === "string" ? JSON.parse(output) : output;
      if (!Array.isArray(parsed?.labels)) throw new Error("Invalid Workers AI labels");
      return JSON.stringify(parsed.labels);
    }
    if (typeof output !== "string" || !output.trim()) throw new Error("Empty Workers AI response");
    return output;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}
