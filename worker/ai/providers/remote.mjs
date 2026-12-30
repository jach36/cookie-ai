// Fixed endpoints keep credentials scoped to their provider.
const endpoints = {
  grok: ["https://api.x.ai/v1/responses", "XAI_API_KEY"],
  openai: ["https://api.openai.com/v1/responses", "OPENAI_API_KEY"],
  gemini: ["https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", "GEMINI_API_KEY"]
};

export async function generate({name,env,model,prompt,system,format,temperature=0,maxTokens=512,timeoutMs=8000,signal}) {
  const [url,key] = endpoints[name];
  const token = env[key]?.trim();
  if (!token || !model) throw Error("Missing model or credential for "+name);
  const schema = {type:"object",properties:{labels:format},required:["labels"],additionalProperties:false};
  const messages = [{role:"system",content:(system || "")+(format ? '\nReturn JSON with the array under "labels".' : "")},
    {role:"user",content:prompt}];
  const chat = name==="gemini";
  const body = chat ? {
    model, messages, temperature, max_tokens:maxTokens,
    ...(format && {response_format:{type:"json_schema",json_schema:{name:"cookie",schema}}})
  } : {
    model, input:messages, store:false, temperature, max_output_tokens:maxTokens,
    ...(format && {text:{format:{type:"json_schema",name:"cookie",schema,strict:false}}})
  };
  const timeout=AbortSignal.timeout(timeoutMs);
  const response=await fetch(url,{method:"POST",redirect:"error",
    headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},
    body:JSON.stringify(body),signal:signal ? AbortSignal.any([signal,timeout]) : timeout});
  if(!response.ok) throw Error(name+" request failed: "+response.status);
  const data=await response.json();
  const text=chat ? data.choices?.[0]?.message?.content :
    data.output?.find(item=>item.type==="message")?.content?.find(part=>part.type==="output_text")?.text;
  if(typeof text!=="string" || !text.trim() || data.status==="incomplete") throw Error("Invalid model response");
  if(!format) return text;
  const {labels}=JSON.parse(text);
  if(!Array.isArray(labels)) throw Error("Missing structured response");
  return JSON.stringify(labels);
}
