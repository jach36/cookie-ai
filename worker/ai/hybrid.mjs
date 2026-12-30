import { planTools } from "./receptionist.mjs";
import { runStructuredAgent } from "./structured-agent.mjs";
import { planMessage } from "./llm-first.mjs";
import { createConversation, updateConversation } from "./conversation/memory.mjs";
import { productReferences } from "./native/interpret.mjs";
import { amountHints } from "./native/tools.mjs";
import { wantsToEndCall } from "./intent/signals.mjs";

// Routing cues identify where context matters. The planner resolves the
// actual meaning, item references, arithmetic and updated quantities.
const edit = /\b(?:instead|change|swap|switch|replace|actually|sorry|meant|mistake|adjust|make|reduce|increase|cut|half|double|twice|triple|each|both|more|less|first|second|last|\d+(?:st|nd|rd|th))\b/i;
const refer = /\b(?:it|those|that|them|same|ones|original|previous|these|kind|earlier)\b/i;
const readback = /\b(?:recap|repeat|remind|summari[sz]e|asked|request|selection|list|read|back|review|go over)\b|\bwhat did i\b/i;
const newTopic = /\b(?:hours?|clos(?:e|ing)|open|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday|manager|human|website|ship|delivery|directions|menu|varieties)\b/i;
const wrapUp = /\b(?:bye|goodbye|take care|all set|that's all|that's it)\b/i;
const stock = tasks=>tasks?.filter(i=>i.intent==="CHECK_INVENTORY") ?? [];

export function chooseRoute(message,c) {
  if (c.offer || c.pendingCheckout || c.pickup?.awaitingArrivalTime || wantsToEndCall(message)) return "structured";
  if (wrapUp.test(message) && !/\b(?:don't|dont|not|wait|hold on)\b/i.test(message)) return "closure";
  const products=productReferences(message);
  const draft=c.draft ?? [];
  if (draft.length && readback.test(message) && !products.length) return "reference";
  if (newTopic.test(message) || /\bflavors\b/i.test(message)) return "structured";
  if (products.length>1 && !draft.length) return "basket";
  const last=c.referenceTasks?.at(-1);
  if (!draft.length && last?.intent!=="PRICING") return "structured";
  const {counts,money}=amountHints(message);
  if (draft.length && !products.length && (counts.length || money.length) &&
      draft.some(i=>!i.quantity && !i.dollarAmount)) return "fill";
  if (edit.test(message) || refer.test(message) ||
      (draft.length && !products.length && counts.length)) return "reference";
  return "structured";
}

function usable({intents,controls,knowledge},reason,draft) {
  if (knowledge.length || intents.some(t=>!["CHECK_INVENTORY","PRICING","BUSINESS_HOURS","MENU","GOODBYE"].includes(t.intent))) return false;
  if (reason==="closure") return intents.length===1 && intents[0].intent==="GOODBYE" && !controls.length && !knowledge.length;
  if (intents.some(t=>t.intent==="GOODBYE")) return false;
  if (controls.length) return controls.length===1 && controls[0]==="RECAP" && draft.length>0 && !intents.length;
  const items=stock(intents);
  if (reason==="basket" && items.length<2) return false;
  if (items.length && draft.length>1 && items.length<draft.length) return false;
  return items.length>0 || intents.some(t=>t.intent==="PRICING");
}

// A readback describes the request, never availability or a completed sale.
function recapText(c) {
  if(c.pendingSpeech?.length){
    const parts=c.pendingSpeech.map(i=>i.quantity+" "+(i.flavor || (i.hint ? i.hint+" cookies" : "cookies")));
    return "I heard "+new Intl.ListFormat("en").format(parts)+". I still need to confirm the flavors.";
  }
  const summary=c.offer?.order?.summary ?? c.savedOrderSummary;
  if(summary) return "You asked for "+summary+".";
  const items=(c.draft ?? []).map(({flavor,quantity,dollarAmount})=>{
    const name=flavor || "cookies";
    if(quantity) return quantity+" "+name;
    if(dollarAmount) return "$"+dollarAmount+" worth of "+name;
    return name;
  });
  return items.length ? "You asked for "+new Intl.ListFormat("en").format(items)+"." :
    "I don't have a cookie list yet. Which cookies did you have in mind?";
}

function isRecap(text) {
  // Leave mixed requests, changes, and questions about stock to the normal flow.
  if (/\b(?:change|swap|replace|instead|add|remove|cancel|available|left|stock|price|cost|hours|close|send|text|pay|hold|transfer|don't|not)\b/i.test(text)) return false;
  const request=/\b(?:recap|repeat|read|review|confirm|remind|go over|summari[sz]e|say|tell me|what|which|how many)\b/i;
  const target=/\b(?:(?:my|the) (?:cookie )?(?:order|list|cart|selection|request)|both (?:counts|flavors)|i (?:just )?(?:asked|said|wanted|ordered|requested)|did i (?:just )?(?:ask for|order|request|say|tell you)|(?:it|that|those) back)\b/i;
  return (request.test(text) && target.test(text)) ||
    /^(?:(?:please|can you|could you) )?(?:recap|read back)(?: please)?[.!? ]*$/i.test(text.trim());
}

export async function runHybridAgent(message,options={}) {
  const {conversation=createConversation(),signal,now=new Date()}=options;
  signal?.throwIfAborted();
  const trial=structuredClone(conversation);
  const start=performance.now();
  const reason=chooseRoute(message,trial);
  let path="structured";
  const planTurn=async ai=>{
    if((options.env ?? options.callOptions?.env)?.RELAY_AGENT==="tools") {
      try {
        const plan=await planTools(message,trial,ai,signal,options.db);
        if(!plan) return null;
        path="tools";
        if(plan.controls.includes("RECAP")) plan.recapText=recapText(trial);
        return plan;
      } catch(error) {
        if(signal?.aborted) throw error;
        path="fallback";
        return null;
      }
    }
    if(reason==="structured") return null;
    path="fallback";
    try {
      const detected=await planMessage(message,trial,ai,signal);
      signal?.throwIfAborted();
      if(!usable(detected,reason,trial.draft ?? [])) return null;
      path=reason;
      if(detected.controls.includes("RECAP")) detected.recapText=recapText(trial);
      return detected;
    } catch(error) {
      if(signal?.aborted) throw error;
      return null;
    }
  };
  let result;
  if(isRecap(message) && !newTopic.test(message) && !trial.pendingCheckout && !wantsToEndCall(message)){
    path="recap";
    result={message,response:recapText(trial),source:"CONTEXT",responseSource:"RECAP",
      boundaryState:"NORMAL",detected:{intents:[],controls:["RECAP"]},
      routed:{actions:[],clarifications:[],inventoryRequests:[]},executed:{results:[]}};
    trial.subject=null;
    updateConversation(trial,result);
  } else {
    result=await runStructuredAgent(message,{...options,conversation:trial,now,planTurn});
  }
  // Relay owns cleanup of any request created while a turn was interrupted.
  if(!options.db) signal?.throwIfAborted();
  const items=stock(result.detected?.intents);
  if(items.length) {
    trial.draft=items;
    delete trial.savedOrderSummary;
  }
  if(trial.offer?.order?.summary) trial.savedOrderSummary=trial.offer.order.summary;
  if(result.responseSource==="CHECKOUT") {
    delete trial.draft;
    if(!trial.offer?.order?.summary) delete trial.savedOrderSummary;
  }
  if(/^(?:cancel|start over|never ?mind|forget it)[.! ]*$/i.test(message.trim()) ||
     result.executed.results.some(r=>r.endCall)) {
    delete trial.draft;
    delete trial.savedOrderSummary;
  }
  for(const key of Object.keys(conversation)) if(!(key in trial)) delete conversation[key];
  Object.assign(conversation,trial);
  const milliseconds=Math.round(performance.now()-start);
  return {...result,path,latency:{milliseconds,seconds:milliseconds/1000}};
}
