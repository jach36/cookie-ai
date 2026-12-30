import { wantsRepeat } from "./repeat-guard.mjs";
import { followupFact, knowledgeReply, matchKnowledge } from "../knowledge.mjs";
import { detectSmallTalk } from "./small-talk.mjs";

const clean = s=>s.toLowerCase().replace(/\u2019/g,"'").replace(/[,.!?]+/g," ").replace(/\s+/g," ").trim();
const more = /^(?:please |can you |could you )?(?:tell me more|explain|elaborate|be more specific|more details|what do you mean|i(?:'m| am)? (?:still )?(?:lost|confused|not sure)|that (?:didn't|doesn't) help)(?: please)?$/;
const contextResult = (response,responseSource,extra={})=>({
  source:"CONTEXT",response,responseSource,boundaryState:"NORMAL",executed:{results:[]},...extra
});

// Keep only the last relevant subject. A new task replaces it, and an
// interrupted turn can't leave a topic disconnected from the spoken answer.
export function rememberSubject(c,result) {
  const labels=result.detected?.knowledge;
  const subject=labels?.length===1 && !result.detected.intents.length ? labels[0] : null;
  const hours=result.responseSource==="HOURS" || (result.detected?.intents?.length===1 &&
    result.detected.intents[0].intent==="BUSINESS_HOURS" && !labels?.length);
  c.subject=result.subject ?? (subject ? {topic:subject,depth:0} : hours ? {topic:"BUSINESS_HOURS"} :
    result.linkSent ? {topic:"LINK_SENT"} : null);
}

export function expandSubject(c,message,labels=[]) {
  const previous=c.subject;
  if(c.offer || c.pendingCheckout || !previous?.topic.startsWith("FAQ_") || labels.length>1) return null;
  const detail=followupFact(previous.topic);
  if(!detail) return null;
  const label=labels[0] ?? matchKnowledge(message);
  if(label && label!==previous.topic && label!==detail.label) return null;
  if(!label && !more.test(clean(message)) && !detail.cues?.some(cue=>(" "+clean(message)+" ").includes(" "+cue+" "))) return null;
  if(previous.depth && detail.question){
    if(previous.depth>=2){
      c.offer={kind:"agent"};
      return contextResult("Would you like me to connect you with someone at the shop?","REPAIR");
    }
    return contextResult(detail.question,"CLARIFICATION",{subject:{...previous,depth:2}});
  }
  if(previous.depth) return contextResult("Which part would you like me to explain?","CLARIFICATION");
  const answer=knowledgeReply([detail.label]);
  return contextResult([answer,detail.question].filter(Boolean).join(" "),"KNOWLEDGE",{
    subject:{topic:previous.topic,depth:1},
    detected:{intents:[],knowledge:[detail.label],source:"CONTEXT"}
  });
}

export function contextualReply(c,message) {
  const text=clean(message);
  if(c.lastResponse && wantsRepeat(message)) return contextResult(c.lastResponse,"RECAP",{subject:c.subject});
  const thanks=detectSmallTalk(text.replace(/^(?:(?:okay|ok|well|great|perfect|alright) )+/,""))==="THANK_YOU";
  if(thanks){
    const done=c.subject?.topic==="LINK_SENT" && !c.offer && !c.pendingCheckout &&
      !c.pendingSpeech && !c.activeTasks?.length && !c.pendingQuestion && !c.pickup?.awaitingArrivalTime && c.state!=="AWAITING_STAFF";
    if(done) return contextResult("You're welcome! Thanks for calling Iverson Cookies. Have a great day!","GOODBYE",{
      detected:{intents:[{intent:"GOODBYE"}]},executed:{results:[{type:"END_CALL",success:true,endCall:true}]}
    });
    if(c.offer) return contextResult("You're welcome!","ACKNOWLEDGMENT");
  }
  if(!c.subject || c.offer || c.pendingCheckout || c.flavorSuggestion || c.pickup?.awaitingArrivalTime) return null;
  if(/\b(?:and|also|plus|price|cost|open|hours|transfer|order|pickup|stock|cookies?|menu|shipping|allerg\w*)\b/.test(text)) return null;
  return expandSubject(c,message);
}
