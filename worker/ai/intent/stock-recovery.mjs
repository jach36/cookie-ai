import { MENU } from "../../business/menu.mjs";
import { normalizeSpeech } from "./speech.mjs";
import { validatedIntent } from "./schema.mjs";

function matchFlavor(text) {
  const key=normalizeSpeech(text).toLowerCase().replace(/\s+cookies?$/,"");
  return MENU.find(name=>name.toLowerCase()===key);
}

// Keep uncertain speech out of executable tasks. Only explicit menu matches
// can complete a line, and a shared ingredient is never a specific flavor.
export function recoverStock(message,c,unavailable=false) {
  const text=message.trim().toLowerCase().replace(/[,.!? ]+$/,"");
  if(/^(cancel|start over|never ?mind|forget it)$/.test(text)){
    delete c.pendingSpeech;
    return null;
  }
  if(c.offer || c.pendingCheckout || c.pickup?.awaitingArrivalTime || c.flavorSuggestion ||
     /\b(?:price|cost|dollars?|bucks?|minutes?|hours?|open|close|pay|send|hold|cancel|order|call|text|tomorrow|today|pm|am|delivery|shipping)\b/.test(text)) return null;
  const prior=c.pendingSpeech;
  const parts=text.replace(/^(?:i (?:want|need)|i'd like|can i get)(?: for)? /,"").split(/\s*,\s*|\s+and\s+/);
  const matches=parts.map(part=>/^([1-9]\d{0,2})(?: ([a-z ]{2,45}))?$/.exec(part));
  let lines;
  if(matches.every(Boolean)){
    if(parts.length>MENU.length) return null;
    lines=matches.map(([,count,words=""])=>{
      const flavor=matchFlavor(words);
      const shared=words && MENU.filter(name=>name.toLowerCase().split(" ").includes(words)).length>1;
      return {quantity:Number(count),flavor,hint:shared ? words : null};
    });
    if(!prior && c.draft?.length>1 && lines.length===1) return null;
    if(!prior && !unavailable && (!lines.every(i=>i.flavor) || c.draft?.length || c.activeTasks?.length)) return null;
    if(!prior && !lines.every(i=>i.flavor) &&
       !/^(?:i (?:want|need)|i'd like|can i get)\b/.test(text) &&
       !lines.some(i=>i.flavor || i.hint) && !/\bcookies?\b/.test(text)) return null;
    if(prior?.length===1 && lines.length===1 && !matches[0][2] && lines[0].quantity!==prior[0].quantity){
      c.pendingSpeech=[prior[0],lines[0]];
      return {intents:[],source:"CONTEXT",stockRecovery:true,
        clarification:"I heard "+prior[0].quantity+" and "+lines[0].quantity+". Could you give me the count and flavor together for each?"};
    }
    if(prior && lines.length===1 && prior.length>1){
      const index=prior.findIndex(i=>i.quantity===lines[0].quantity && (!i.flavor || i.flavor===lines[0].flavor));
      if(index<0) return null;
      lines=prior.map((line,i)=>i===index ? lines[0] : line);
    }
  } else if(prior && matchFlavor(text)){
    const index=prior.findIndex(i=>!i.flavor);
    lines=prior.map((line,i)=>i===index ? {...line,flavor:matchFlavor(text)} : line);
  } else return null;

  const missing=lines.find(i=>!i.flavor);
  if(missing){
    c.pendingSpeech=lines;
    const known=lines.filter(i=>i.flavor).map(i=>i.quantity+" "+i.flavor);
    const prefix=known.length ? "I heard "+known.join(" and ")+". " : "";
    const question=missing.hint ? "Which flavor did you mean for the "+missing.quantity+" "+missing.hint+" cookies?" :
      "Which flavor did you want for the "+missing.quantity+" cookies?";
    return {intents:[],source:"CONTEXT",clarification:prefix+question,stockRecovery:true};
  }
  delete c.pendingSpeech;
  const intents=lines.map(({quantity,flavor})=>({intent:"CHECK_INVENTORY",quantity,flavor}));
  return {...validatedIntent.parse({intents}),source:"FAST_PATH"};
}
