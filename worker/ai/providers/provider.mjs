import { generate as ollama } from "./ollama.mjs";
import { generate as cloudflare } from "./cloudflare.mjs";
import { generate as remote } from "./remote.mjs";

const providers = new Map([
  ["ollama", {generate:ollama, model:"llama3.2:3b"}],
  ["cloudflare", {generate:cloudflare, model:"@cf/meta/llama-3.3-70b-instruct-fp8-fast"}],
  ["grok",{generate:remote,model:"grok-4.7"}],
  ["openai",{generate:remote,model:"gpt-4.1-mini"}],
  ["gemini",{generate:remote,model:"gemini-2.5-flash"}]
]);

export function getProvider(name = "ollama") {
  if (!providers.has(name)) throw new Error("Unsupported AI provider: " + name);
  return providers.get(name).generate;
}

function bounded(value,min,max,otherwise) {
  const n=Number(value);
  return value!==undefined && Number.isFinite(n) && n>=min && n<=max ? n : otherwise;
}

// Bind credentials per request. A role override never inherits a different provider's model.
export function createProvider(env = {}, defaults = {}, role="live") {
  const read=key=>env[role.toUpperCase()+"_AI_"+key]?.trim();
  const legacy=env.AI_PROVIDER?.trim().toLowerCase() || (env.AI ? "cloudflare" : "ollama");
  const name=read("PROVIDER")?.toLowerCase() || legacy;
  const modelFor=n=>(n==="ollama" && defaults.model) || providers.get(n)?.model;
  const model=read("MODEL") || (legacy===name && env.AI_MODEL?.trim()) || modelFor(name);
  const baseUrl=env.OLLAMA_BASE_URL?.trim().replace(/\/$/,"") || defaults.baseUrl;
  const fallback=read("FALLBACK_PROVIDER")?.toLowerCase();
  const provider={name,model,async generate(options) {
    const timeoutMs=Math.floor(bounded(read("TIMEOUT_MS"),100,20000,options.timeoutMs ?? 8000));
    const start=performance.now();
    const run=(n,m,ms)=>getProvider(n)({...options,model:m,name:n,env,baseUrl,binding:env.AI,
      temperature:bounded(read("TEMPERATURE"),0,2,options.temperature),
      maxTokens:Math.min(options.maxTokens ?? 512,Math.floor(bounded(read("MAX_TOKENS"),1,8192,8192))),
      timeoutMs:ms});
    try {
      const primaryMs=fallback && fallback!==name ? Math.floor(timeoutMs*0.65) : timeoutMs;
      const output=await run(name,model,primaryMs);
      provider.used={name,model};
      return output;
    } catch(error) {
      const left=Math.floor(timeoutMs-(performance.now()-start));
      if(options.signal?.aborted || !fallback || fallback===name || left<100) throw error;
      const second=read("FALLBACK_MODEL") || modelFor(fallback);
      const output=await run(fallback,second,left);
      provider.used={name:fallback,model:second};
      return output;
    }
  }};
  return provider;
}
