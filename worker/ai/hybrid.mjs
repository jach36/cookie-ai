import { runStructuredAgent } from "./structured-agent.mjs";
import { runLlmFirstAgent } from "./llm-first.mjs";
import { createConversation, rememberSpoken } from "./conversation/memory.mjs";
import { productReferences } from "./native/interpret.mjs";
import { amountHints } from "./native/tools.mjs";
import { wantsToEndCall } from "./intent/signals.mjs";

// Routing cues identify where context matters. The planner resolves the
// actual meaning, item references, arithmetic and updated quantities.
const edit = /\b(?:instead|change|swap|switch|replace|actually|sorry|meant|mistake|adjust|make|reduce|increase|cut|half|double|twice|triple|each|both|more|less|first|second|last|\d+(?:st|nd|rd|th))\b/i;
const refer = /\b(?:it|those|that|them|same|ones|original|previous|these|kind|earlier)\b/i;
const readback = /\b(?:recap|repeat|remind|summari[sz]e|asked|request|selection|list|read|back|review|go over)\b|\bwhat did i\b/i;
const newTopic = /\b(?:hours?|clos(?:e|ing)|open|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday|manager|human|website|ship|delivery|directions|menu|flavors|varieties)\b/i;
const wrapUp = /\b(?:bye|goodbye|take care|all set|that's all|that's it)\b/i;
const stock = tasks=>tasks?.filter(i=>i.intent==="CHECK_INVENTORY") ?? [];

export function chooseRoute(message,c) {
  if (c.offer || c.pendingCheckout || c.pickup?.awaitingArrivalTime || wantsToEndCall(message)) return "structured";
  if (wrapUp.test(message) && !/\b(?:don't|dont|not|wait|hold on)\b/i.test(message)) return "closure";
  const products=productReferences(message);
  const draft=c.draft ?? [];
  if (draft.length && readback.test(message) && !products.length) return "reference";
  if (newTopic.test(message)) return "structured";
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

function usable(plan,reason,draft) {
  if (plan.source==="UNAVAILABLE") return false;
  const {intents,controls,knowledge}=plan.detected;
  if (intents.some(t=>["UNKNOWN","GENERAL","TRANSFER","RESERVATION","REWARDS_BALANCE"].includes(t.intent))) return false;
  if (reason==="closure") return intents.length===1 && intents[0].intent==="GOODBYE" && !controls.length && !knowledge.length;
  if (intents.some(t=>t.intent==="GOODBYE")) return false;
  if (controls.length) return controls.length===1 && controls[0]==="RECAP" && draft.length>0 && !intents.length;
  const items=stock(intents);
  if (items.length && draft.length>1 && items.length<draft.length) return false;
  return items.length>0 || intents.some(t=>t.intent==="PRICING");
}

// Isolated lab runner. No live DB, Square, Twilio, or transfer options are
// forwarded. A rejected plan cannot mutate the caller's real session.
export async function runHybridAgent(message,{conversation=createConversation(),env={},now=new Date(),signal}={}) {
  const {AI,AI_PROVIDER,AI_MODEL,OLLAMA_BASE_URL}=env;
  const options={env:{AI,AI_PROVIDER,AI_MODEL,OLLAMA_BASE_URL},now,inventoryNow:now,signal};
  const reason=chooseRoute(message,conversation);
  let trial=structuredClone(conversation), result, path=reason;
  if(reason!=="structured"){
    result=await runLlmFirstAgent(message,{...options,conversation:trial});
    if(!usable(result,reason,conversation.draft ?? [])){
      trial=structuredClone(conversation);
      result=null;
      path="fallback";
    }
  }
  if(!result) result=await runStructuredAgent(message,{...options,conversation:trial});
  signal?.throwIfAborted();
  const items=stock(result.detected?.intents);
  if(items.length) trial.draft=items;
  if(/^(?:cancel|start over|never ?mind|forget it)[.! ]*$/i.test(message.trim()) || trial.state==="ENDED") delete trial.draft;
  if(/\b(?:connect|transfer|put you through|get (?:a|the) manager|send (?:you )?(?:a |the )?(?:text|link))\b/i.test(result.response) &&
      !/\b(?:can't|cannot|unable|couldn't)\b/i.test(result.response)){
    result.response="I can't send a message or transfer your call from this test line.";
    rememberSpoken(trial,result.response);
  }
  for(const key of Object.keys(conversation)) if(!(key in trial)) delete conversation[key];
  Object.assign(conversation,trial);
  return {...result,path};
}
