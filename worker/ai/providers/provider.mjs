import { generate as ollama } from "./ollama.mjs";
import { generate as cloudflare } from "./cloudflare.mjs";

const providers = new Map([
  ["ollama", {generate:ollama, model:"llama3.2:3b"}],
  ["cloudflare", {generate:cloudflare, model:"@cf/meta/llama-3.3-70b-instruct-fp8-fast"}]
]);

export function getProvider(name = "ollama") {
  if (!providers.has(name)) throw new Error("Unsupported AI provider: " + name);
  return providers.get(name).generate;
}

// Bind configuration per request. Never store Worker bindings in caller memory.
export function createProvider(env = {}, defaults = {}) {
  const name = env.AI_PROVIDER?.trim().toLowerCase() || (env.AI ? "cloudflare" : "ollama");
  const model = env.AI_MODEL?.trim() || (name === "ollama" && defaults.model) || providers.get(name)?.model;
  const baseUrl = env.OLLAMA_BASE_URL?.trim().replace(/\/$/, "") || defaults.baseUrl;
  const binding = env.AI;
  return {
    name, model,
    async generate(options) {
      return getProvider(name)({...options, model, baseUrl, binding});
    }
  };
}
