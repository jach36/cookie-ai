import { liveCounterEnabled } from "./inventory/live-counter.mjs";
import { callOptions } from "./voice/pickup-link.mjs";
import { handleGather } from "./voice/gather.mjs";
import { expireRequests } from "./inventory/requests/repository.mjs";
import { readCards, submitCard } from './inventory/requests/dashboard.mjs'
import { validateTwilioRequest } from "./voice/signature.mjs";
import { createRelayResponse } from "./voice/twiml.mjs";
import { isStaff } from "./auth/staff.mjs";

export async function route(req,env,ctx){
 const u=new URL(req.url),db=env.DB,now=Date.now()
 const sql=(q,...a)=>db.prepare(q).bind(...a)
 const clean=()=>sql('DELETE FROM checks WHERE expires<=?',now).run()
 const localDemo=env.LOCAL_DEMO==='true'&&['localhost','127.0.0.1'].includes(u.hostname)
 const staff=(u.pathname==='/counter'||u.pathname==='/practice')?(localDemo||await isStaff(req,env)):false
 const reject=()=>new Response('Unavailable',{status:404})
 if(u.pathname==='/practice')return staff?(await import('./browser-voice.mjs')).browserVoice(req,env):reject()
 if(u.pathname==='/counter'){
  if(!staff)return reject()
  if(!liveCounterEnabled(env)){
   return Response.json([],{status:req.method==='GET'?200:503,headers:{'Cache-Control':'no-store','X-Counter-Status':'paused'}})
  }
  if(req.method==='POST'){
   if(req.headers.get('origin')!==u.origin||req.headers.get('content-type')!=='application/json')return reject()
   const input=await req.json().catch(()=>null)
   const code=await submitCard(db,input,now)
   if(code!==200)return new Response(null,{status:code})
  } else if(req.method!=='GET')return reject()
  return Response.json(await readCards(db),{headers:{'Cache-Control':'no-store'}})
 }
  if (
    !env.VOICE_PATH ||
    u.pathname !== "/voice/" + env.VOICE_PATH ||
    req.method !== "POST"
  ) {
    return reject();
  }

  const key = u.searchParams.get("step");
  const unsignedDemo =
    env.LOCAL_DEMO === "true" &&
    env.ALLOW_UNSIGNED_TRIAL_CALLS === "true" &&
    env.VOICE_ENGINE?.trim().toLowerCase() === "gather" &&
    !req.headers.has("X-Twilio-Signature") &&
    req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === "application/x-www-form-urlencoded";

  // A supplied signature must always validate, including during a demo.
  if (!unsignedDemo && !(await validateTwilioRequest(req, env))) {
    return new Response("Forbidden", { status: 403 });
  }

  const data = new URLSearchParams(await req.text());
  const browserCall = data.has("CookieTicket") || key?.startsWith("ai-");
  if (unsignedDemo) {
    // These fields filter accidental traffic. They do not authenticate the caller.
    if (browserCall || !env.TWILIO_ACCOUNT_SID ||
        data.getAll("AccountSid").length !== 1 ||
        data.get("AccountSid") !== env.TWILIO_ACCOUNT_SID ||
        data.getAll("CallSid").length !== 1 ||
        !/^CA[0-9a-f]{32}$/i.test(data.get("CallSid") || "")) {
      return new Response("Forbidden", { status: 403 });
    }
    console.warn("Demo mode: accepted an unsigned Gather request");
  }
  // Optional signed status callback for callers who disconnect during Gather.
  if (u.searchParams.get("completed") === "1") {
    if (unsignedDemo || browserCall || !data.get("CallSid")) return reject();
    if (data.get("CallStatus") === "completed" && env.VOICE_ENGINE?.trim().toLowerCase() === "gather") {
      const { finishGatherCall } = await import("./voice/gather.mjs");
      await finishGatherCall(db, data.get("CallSid"), ctx, env);
    }
    return new Response(null,{status:204});
  }
  if (browserCall) return (await import("./browser-voice.mjs")).browserVoice(req, env, data);
  if (!key) {
    await clean();
    await expireRequests(db, now);
    if (env.VOICE_ENGINE?.trim().toLowerCase() === "conversationrelay") {
      return createRelayResponse(env, data.get("ForwardedFrom"));
    }
  }
  const simulated = unsignedDemo && env.SIMULATION_TIME ? Date.parse(env.SIMULATION_TIME) : NaN;
  const businessNow = Number.isFinite(simulated) ? new Date(simulated) : new Date();
  return handleGather({ options: callOptions(env, !unsignedDemo, data.get("From")), db, data, key, ctx, businessNow, endpoint: env.PUBLIC_BASE_URL.replace(/\/$/, "") + u.pathname });
}
